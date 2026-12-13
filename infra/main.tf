# Everything here sits in AWS's always-free allowances (see README, "What it costs"):
# Lambda + function URL, DynamoDB provisioned 5/5, EventBridge Scheduler, CloudWatch (6 alarms,
# 7-day logs), SNS email, SSM standard parameter, one budget. No API Gateway, EC2, RDS or NAT.

locals {
  name = "traffic-ask"
  dist = "${path.module}/../api/dist"
}

# ---------------- data ----------------
resource "aws_dynamodb_table" "main" {
  name           = local.name
  billing_mode   = "PROVISIONED" # on-demand is billed per request; provisioned is free up to 25/25
  read_capacity  = 5
  write_capacity = 5
  hash_key       = "pk"
  range_key      = "sk"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
  point_in_time_recovery {
    enabled = false # billed; the data can be reloaded from Traffic Watch at any time
  }
}

resource "aws_ssm_parameter" "gemini_key" {
  name  = "/${local.name}/gemini-key"
  type  = "SecureString" # AWS-managed key: no charge
  value = "set-by-deploy"
  lifecycle { ignore_changes = [value] } # the deploy job writes the real key
}

# ---------------- functions ----------------
data "archive_file" "api" {
  type        = "zip"
  source_dir  = "${local.dist}/api"
  output_path = "${path.module}/.build/api.zip"
}
data "archive_file" "ingest" {
  type        = "zip"
  source_dir  = "${local.dist}/ingest"
  output_path = "${path.module}/.build/ingest.zip"
}

locals {
  lambda_trust = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

# The public api reads records and updates only its own usage counter (pk "usage"); it cannot write
# records. Only it can read the Gemini key.
resource "aws_iam_role" "api" {
  name               = "${local.name}-api"
  assume_role_policy = local.lambda_trust
}
resource "aws_iam_role_policy" "api" {
  name = "${local.name}-api"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:Query", "dynamodb:GetItem"], Resource = aws_dynamodb_table.main.arn },
      { Effect = "Allow", Action = "dynamodb:UpdateItem", Resource = aws_dynamodb_table.main.arn, Condition = { "ForAllValues:StringEquals" = { "dynamodb:LeadingKeys" = ["usage"] } } },
      { Effect = "Allow", Action = "ssm:GetParameter", Resource = aws_ssm_parameter.gemini_key.arn },
      { Effect = "Allow", Action = "kms:Decrypt", Resource = "*", Condition = { StringEquals = { "kms:ViaService" = "ssm.${var.region}.amazonaws.com" } } },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.api.arn}:*" },
    ]
  })
}

# ingest writes records and cameras; it needs no read and no key
resource "aws_iam_role" "ingest" {
  name               = "${local.name}-ingest"
  assume_role_policy = local.lambda_trust
}
resource "aws_iam_role_policy" "ingest" {
  name = "${local.name}-ingest"
  role = aws_iam_role.ingest.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "dynamodb:BatchWriteItem", Resource = aws_dynamodb_table.main.arn },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.ingest.arn}:*" },
    ]
  })
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.name}-api"
  retention_in_days = 7
}
resource "aws_cloudwatch_log_group" "ingest" {
  name              = "/aws/lambda/${local.name}-ingest"
  retention_in_days = 7
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256
  memory_size      = 512
  timeout          = 30
  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }
  environment {
    variables = {
      TABLE             = aws_dynamodb_table.main.name
      GEMINI_MODEL      = var.gemini_model
      GEMINI_KEY_PARAM  = aws_ssm_parameter.gemini_key.name
      DAILY_MODEL_CALLS = tostring(var.daily_model_calls)
      ALLOW_ORIGIN      = var.allow_origin
    }
  }
}

resource "aws_lambda_function" "ingest" {
  function_name    = "${local.name}-ingest"
  role             = aws_iam_role.ingest.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.ingest.output_path
  source_code_hash = data.archive_file.ingest.output_base64sha256
  memory_size      = 256
  timeout          = 60
  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.ingest.name
  }
  environment {
    variables = { TABLE = aws_dynamodb_table.main.name }
  }
}

# public HTTPS endpoint without API Gateway; CORS is answered by the function itself
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"
}
resource "aws_lambda_permission" "url" {
  statement_id           = "public-url"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}
resource "aws_lambda_permission" "url_invoke" {
  statement_id             = "public-url-invoke"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "*"
  invoked_via_function_url = true
}

# ---------------- hourly ingest ----------------
resource "aws_iam_role" "scheduler" {
  name = "${local.name}-scheduler"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "scheduler.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_role_policy" "scheduler" {
  name = "${local.name}-scheduler"
  role = aws_iam_role.scheduler.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.ingest.arn }]
  })
}
resource "aws_scheduler_schedule" "ingest" {
  name                = "${local.name}-ingest"
  schedule_expression = "rate(1 hour)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_lambda_function.ingest.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ backfill = false })
  }
}

# ---------------- alerts ----------------
resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# the api logs one JSON line per request (api/src/handler.ts)
resource "aws_cloudwatch_log_metric_filter" "api_5xx" {
  name           = "${local.name}-api-5xx"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = "{ $.status >= 500 }"
  metric_transformation {
    name          = "Api5xx"
    namespace     = "TrafficAsk"
    value         = "1"
    default_value = "0"
  }
}
resource "aws_cloudwatch_log_metric_filter" "model_errors" {
  name           = "${local.name}-model-errors"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = "{ $.modelError IS TRUE }"
  metric_transformation {
    name          = "ModelErrors"
    namespace     = "TrafficAsk"
    value         = "1"
    default_value = "0"
  }
}

locals {
  alarms = {
    api-errors     = { ns = "AWS/Lambda", metric = "Errors", fn = aws_lambda_function.api.function_name, period = 3600, threshold = 3, op = "GreaterThanOrEqualToThreshold", missing = "notBreaching", stat = "Sum" }
    ingest-errors  = { ns = "AWS/Lambda", metric = "Errors", fn = aws_lambda_function.ingest.function_name, period = 21600, threshold = 3, op = "GreaterThanOrEqualToThreshold", missing = "notBreaching", stat = "Sum" }
    api-throttles  = { ns = "AWS/Lambda", metric = "Throttles", fn = aws_lambda_function.api.function_name, period = 3600, threshold = 1, op = "GreaterThanOrEqualToThreshold", missing = "notBreaching", stat = "Sum" }
    ingest-stalled = { ns = "AWS/Lambda", metric = "Invocations", fn = aws_lambda_function.ingest.function_name, period = 21600, threshold = 1, op = "LessThanThreshold", missing = "breaching", stat = "Sum" }
    api-5xx        = { ns = "TrafficAsk", metric = "Api5xx", fn = null, period = 3600, threshold = 10, op = "GreaterThanOrEqualToThreshold", missing = "notBreaching", stat = "Sum" }
    model-errors   = { ns = "TrafficAsk", metric = "ModelErrors", fn = null, period = 3600, threshold = 5, op = "GreaterThanOrEqualToThreshold", missing = "notBreaching", stat = "Sum" }
  }
}
resource "aws_cloudwatch_metric_alarm" "all" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.ns
  metric_name         = each.value.metric
  dimensions          = each.value.fn == null ? null : { FunctionName = each.value.fn }
  statistic           = each.value.stat
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = each.value.op
  treat_missing_data  = each.value.missing
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

resource "aws_budgets_budget" "cost" {
  name         = "${local.name}-cost"
  budget_type  = "COST"
  limit_amount = "1"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}
