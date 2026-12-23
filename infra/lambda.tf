# VPC lookup so lambdas can reach the RDS instance.
# The database lives in the default VPC, so we pull that along with its subnets
# and the default security group, which already has a self-referencing inbound rule
# that lets anything inside the group talk to anything else in the same group.
data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

data "aws_security_group" "default" {
  name   = "default"
  vpc_id = data.aws_vpc.default.id
}

locals {
  # Discover every lambda.json file that exists under the backend/ directory.
  # Each Lambda function lives in its own folder and has a lambda.json that
  # describes its HTTP method, path, runtime, and other settings.
  lambda_config_files = fileset("${path.root}/../backend", "**/lambda.json")

  # Read every discovered lambda.json and key it by its folder path.
  lambda_configs_raw = {
    for f in local.lambda_config_files :
    dirname(f) => jsondecode(file("${path.root}/../backend/${f}"))
  }

  # Normalize each config: fill in any missing fields with sensible defaults
  # and ensure the route path always starts with a leading slash.
  lambda_configs = {
    for folder, cfg in local.lambda_configs_raw :
    folder => {
      runtime     = lookup(cfg, "runtime", "python3.12")
      memory_size = lookup(cfg, "memory_size", 128)
      timeout     = lookup(cfg, "timeout", 10)
      handler     = lookup(cfg, "handler", "app.lambda_handler")
      method      = upper(lookup(cfg, "method", "GET"))
      path = (
        startswith(lookup(cfg, "path", replace(basename(folder), "-lambda", "")), "/")
        ? lookup(cfg, "path", replace(basename(folder), "-lambda", ""))
        : "/${lookup(cfg, "path", replace(basename(folder), "-lambda", ""))}"
      )
    }
  }

  # Collect all route keys (e.g. "GET /crime-data") for the uniqueness check below.
  route_keys = [
    for _, cfg in local.lambda_configs :
    "${cfg.method} ${cfg.path}"
  ]

  # Full set of HTTP methods the API Gateway CORS config is allowed to accept.
  allowed_http_methods = toset([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
    "HEAD"
  ])

  # Build the list of HTTP methods to include in the CORS preflight response.
  # We always add OPTIONS so browsers can complete the preflight handshake.
  cors_allow_methods = sort(distinct(concat(
    [for cfg in values(local.lambda_configs) : cfg.method],
    ["OPTIONS"]
  )))
}

# Fail fast if two lambdas are mapped to the same method and path combination.
# API Gateway would accept the duplicate but only one route would ever be hit.
check "lambda_routes_are_unique" {
  assert {
    condition     = length(local.route_keys) == length(distinct(local.route_keys))
    error_message = "Duplicate API routes detected. Each lambda.json must define a unique combination of method and path."
  }
}

# Fail fast if a lambda.json specifies an HTTP method that API Gateway does not support.
check "lambda_methods_are_valid" {
  assert {
    condition     = alltrue([for cfg in values(local.lambda_configs) : contains(local.allowed_http_methods, cfg.method)])
    error_message = "Invalid HTTP method found in lambda.json. Allowed methods are GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD."
  }
}

# Zip each Lambda's source directory so Terraform can upload it to AWS.
# The output_base64sha256 hash is used below to detect when code has changed
# and trigger a new deployment.
data "archive_file" "lambda_zip" {
  for_each    = local.lambda_configs
  type        = "zip"
  source_dir  = "${path.root}/../backend/${each.key}"
  output_path = "${path.module}/.terraform/${replace(each.key, "/", "-")}.zip"
}

# S3 bucket that holds every Lambda deployment package.
# Uploading via S3 raises the effective size limit from 50 MB (direct) to
# 250 MB (unzipped), which is required for the ML-heavy predict-conditions
# Lambda whose zip exceeds 50 MB.
resource "aws_s3_bucket" "lambda_artifacts" {
  bucket = "${var.project_name}-lambda-artifacts-wa"
}

resource "aws_s3_bucket_versioning" "lambda_artifacts" {
  bucket = aws_s3_bucket.lambda_artifacts.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "lambda_artifacts" {
  bucket = aws_s3_bucket.lambda_artifacts.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Upload each Lambda zip to S3 before creating the function.
resource "aws_s3_object" "lambda_zip" {
  for_each = local.lambda_configs

  bucket = aws_s3_bucket.lambda_artifacts.bucket
  key    = "${replace(each.key, "/", "-")}.zip"
  source = data.archive_file.lambda_zip[each.key].output_path
  etag   = data.archive_file.lambda_zip[each.key].output_md5
}

# Create one Lambda function per discovered backend folder.
# The function name, runtime, handler, memory, and timeout all come from the
# lambda.json in that folder (with defaults applied above).
resource "aws_lambda_function" "lambda" {
  for_each = local.lambda_configs

  function_name = "${var.project_name}-${replace(each.key, "/", "-")}"
  role          = aws_iam_role.lambda_exec.arn
  runtime       = each.value.runtime
  handler       = each.value.handler
  memory_size   = each.value.memory_size
  timeout       = each.value.timeout

  s3_bucket         = aws_s3_bucket.lambda_artifacts.bucket
  s3_key            = aws_s3_object.lambda_zip[each.key].key
  s3_object_version = aws_s3_object.lambda_zip[each.key].version_id
  source_code_hash  = data.archive_file.lambda_zip[each.key].output_base64sha256

  # Place the lambda in the same VPC as RDS so it can reach the database.
  # Uses the default VPC subnets and the default security group.
  vpc_config {
    subnet_ids         = data.aws_subnets.default.ids
    security_group_ids = [data.aws_security_group.default.id]
  }

  # Pass database credentials and other config as environment variables
  # so the Lambda code can read them at runtime without hardcoding secrets.
  environment {
    variables = {
      DB_HOST                        = var.db_host
      DB_PORT                        = var.db_port
      DB_NAME                        = var.db_name
      DB_USER                        = var.db_user
      DB_PASSWORD                    = var.db_password
      GOOGLE_MAPS_API_KEY            = var.google_maps_api_key
      GROQ_API_KEY                   = var.groq_api_key
      FRONTEND_BASE_URL              = var.frontend_base_url
      LOCATION_SHARE_DEFAULT_MINUTES = var.location_share_default_minutes
    }
  }
}

# Create a CloudWatch log group for each Lambda so logs are retained for a
# defined number of days rather than kept forever (which would grow the bill).
resource "aws_cloudwatch_log_group" "lambda" {
  for_each = aws_lambda_function.lambda

  name              = "/aws/lambda/${each.value.function_name}"
  retention_in_days = var.lambda_log_retention_days
}
