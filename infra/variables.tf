# AWS region where all resources will be deployed.
# ap-southeast-2 is Sydney, which is closest to our users.
variable "aws_region" {
  type    = string
  default = "ap-southeast-2"
}

# A short name used as a prefix on every resource so we can easily identify
# what belongs to this project in the AWS console.
variable "project_name" {
  type    = string
  default = "shieldwalk"
}

# Which origins are allowed to call the API from a browser.
# The wildcard default is fine for development; tighten this in production.
variable "cors_allowed_origins" {
  type    = list(string)
  default = ["*"]
}

# Which request headers the browser is allowed to send to the API.
variable "cors_allowed_headers" {
  type    = list(string)
  default = ["content-type", "authorization"]
}

# How many days CloudWatch keeps Lambda logs before deleting them.
# 14 days is a reasonable balance between debuggability and cost.
variable "lambda_log_retention_days" {
  type    = number
  default = 14
}

# Database connection details. These are marked sensitive so Terraform will
# not print their values in plan or apply output.
variable "db_host" {
  type      = string
  sensitive = true
}

variable "db_port" {
  type    = string
  default = "5432"
}

variable "db_name" {
  type      = string
  sensitive = true
}

variable "db_user" {
  type      = string
  sensitive = true
}

variable "db_password" {
  type      = string
  sensitive = true
}

# Google Maps API key used by Lambda functions that return location data.
# Marked sensitive so it does not appear in Terraform output.
variable "google_maps_api_key" {
  type      = string
  sensitive = true
}

variable "groq_api_key" {
  type        = string
  sensitive   = true
  description = "Groq API key for companion-ai-lambda"
}

# The base URL of the frontend app, passed to Lambdas that need to generate
# links back to the app (e.g. location sharing emails). Empty string by default.
variable "frontend_base_url" {
  type    = string
  default = ""
}

# How long a shared location link stays active, in minutes.
# Passed to the location sharing Lambda as an environment variable.
variable "location_share_default_minutes" {
  type    = string
  default = "60"
}
