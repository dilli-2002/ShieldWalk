# The base URL of the deployed API Gateway. Paste this into the frontend
# environment variables (VITE_API_BASE_URL) to point the app at the right API.
output "api_endpoint" {
  value = aws_apigatewayv2_api.http.api_endpoint
}

# A map of each Lambda's internal folder key to its deployed function name in AWS.
# Useful for quickly finding a function in the AWS console or running aws lambda invoke.
output "lambda_names" {
  value = {
    for k, v in aws_lambda_function.lambda : k => v.function_name
  }
}

# A summary of every registered API route: its HTTP method, path, and the full
# route key that API Gateway uses to match incoming requests.
output "routes" {
  value = {
    for k, v in local.lambda_configs :
    k => {
      method    = v.method
      path      = v.path
      route_key = "${v.method} ${v.path}"
    }
  }
}
