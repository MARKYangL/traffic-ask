variable "region" {
  type    = string
  default = "us-west-2"
}
variable "alert_email" {
  description = "Where alarms and the budget alert go. From a GitHub secret; never committed."
  type        = string
  sensitive   = true
}
variable "gemini_model" {
  type    = string
  default = "gemini-flash-lite-latest"
}
variable "daily_model_calls" {
  description = "Daily cap on Gemini calls: the key's free daily limit minus about 120 for the weekly evaluation."
  type        = number
  default     = 200
}
variable "allow_origin" {
  type    = string
  default = "https://markyangl.github.io"
}
variable "github_repo" {
  type    = string
  default = "MARKYangL/traffic-ask"
}
