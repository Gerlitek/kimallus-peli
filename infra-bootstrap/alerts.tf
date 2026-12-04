# Mail to the owner from the application's alarms (the kill switch in the CDK api stack).
# Here and not in CDK: the address stays in terraform.tfvars, outside the repo and the
# stack templates, and the confirmed subscription outlives any stack.
# The owner confirms the subscription once from the mail AWS sends after `apply`.
# No encryption with the AWS managed SNS key: CloudWatch alarms cannot publish to it.
resource "aws_sns_topic" "alerts" {
  name = "kimallus-alerts" # the api stack refers to it by name
}

resource "aws_sns_topic_subscription" "alerts_mail" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}
