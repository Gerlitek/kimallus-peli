# Organization-wide budget in the management account. With consolidated billing
# the management account sees every member account's costs. This budget watches
# only the accounts that should cost nothing (management, identity admin), so it
# does not repeat the workload account's own alerts (budget.tf).
locals {
  org_budget_limit_usd = 1
}

resource "aws_budgets_budget" "other_accounts" {
  provider = aws.management

  name         = "kimallus-org-other-accounts"
  budget_type  = "COST"
  limit_amount = tostring(local.org_budget_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "LinkedAccount"
    values = var.other_account_ids
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = local.org_budget_limit_usd
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}
