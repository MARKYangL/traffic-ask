output "api_url" { value = aws_lambda_function_url.api.function_url }
output "table_name" { value = aws_dynamodb_table.main.name }
output "ingest_function" { value = aws_lambda_function.ingest.function_name }
