# Web ACL for the CloudFront distribution. It is required by, and included in,
# the CloudFront flat-rate Free plan. Outside a plan a web ACL costs 5 USD/month:
# if the plan is cancelled, remove this file's resources too.
#
# The rate limits are the second layer of the cost guards. They cap how many
# requests reach S3 and Lambda at all, and they block and release by themselves.
# The Free plan allows 5 rules and no rule groups.
locals {
  # About 140 full page loads in 5 minutes. A month at the cap is about
  # 8.6 million requests, a few dollars of S3 requests if none were cached.
  waf_limit_all_per_5min = 1000
  waf_limit_ip_per_5min  = 300
}

resource "aws_wafv2_web_acl" "site" {
  provider = aws.us_east_1 # CloudFront web ACLs live in us-east-1

  name        = "kimallus-site"
  description = "Rate limits for the Kimallus distribution"
  scope       = "CLOUDFRONT"

  default_action {
    allow {}
  }

  rule {
    name     = "limit-per-ip"
    priority = 1

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit                 = local.waf_limit_ip_per_5min
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "kimallus-limit-per-ip"
      sampled_requests_enabled   = false # samples would store IP addresses
    }
  }

  rule {
    name     = "limit-all"
    priority = 2

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit                 = local.waf_limit_all_per_5min
        evaluation_window_sec = 300
        aggregate_key_type    = "CONSTANT" # one counter for all requests

        # CONSTANT needs a scope. The Free plan allows only a few statement types
        # (no byte match), so the scope is "every country except Antarctica":
        # in practice all requests, and nobody is blocked by country.
        scope_down_statement {
          not_statement {
            statement {
              geo_match_statement {
                country_codes = ["AQ"]
              }
            }
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "kimallus-limit-all"
      sampled_requests_enabled   = false
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "kimallus-site"
    sampled_requests_enabled   = false
  }
}
