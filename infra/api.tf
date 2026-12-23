# Create the HTTP API Gateway that sits in front of all Lambda functions.
# HTTP API (v2) is cheaper and faster than REST API (v1) and is the right
# choice when you just need simple Lambda proxy routing.
# CORS is configured here at the API level so every route inherits it.
resource "aws_apigatewayv2_api" "http" {
  name          = "${var.project_name}-http-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = var.cors_allowed_origins
    allow_methods = local.cors_allow_methods
    allow_headers = var.cors_allowed_headers
    max_age       = 300
  }
}

# The default stage is the single deployment stage for this API.
# auto_deploy means any route or integration change is deployed immediately
# without a manual deploy step.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true
}

# Wire each Lambda function to the API as an AWS_PROXY integration.
# AWS_PROXY means API Gateway forwards the raw HTTP request to Lambda and
# returns whatever Lambda returns, without any transformation in between.
# payload_format_version 2.0 gives Lambda a cleaner event shape to work with.
resource "aws_apigatewayv2_integration" "lambda" {
  for_each = aws_lambda_function.lambda

  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = each.value.invoke_arn
  payload_format_version = "2.0"
}

# Create one route per Lambda using the method and path from its lambda.json.
# For example, a lambda with method=GET and path=/crime-data gets the route
# key "GET /crime-data", which maps incoming requests to that Lambda's integration.
resource "aws_apigatewayv2_route" "lambda" {
  for_each = local.lambda_configs

  api_id    = aws_apigatewayv2_api.http.id
  route_key = "${each.value.method} ${each.value.path}"
  target    = "integrations/${aws_apigatewayv2_integration.lambda[each.key].id}"
}

# Allow API Gateway to invoke each Lambda function.
# Without this permission, API Gateway would get a 500 when trying to call Lambda.
# The source_arn wildcard lets any method on any route trigger the function,
# which keeps the permission in sync automatically as routes are added.
resource "aws_lambda_permission" "allow_apigw" {
  for_each = aws_lambda_function.lambda

  statement_id  = "AllowExecutionFromAPIGateway-${replace(each.key, "/", "-")}"
  action        = "lambda:InvokeFunction"
  function_name = each.value.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
