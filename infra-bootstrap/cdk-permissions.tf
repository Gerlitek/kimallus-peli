# What a CDK deploy may do. `cdk bootstrap` gives CloudFormation AdministratorAccess
# by default; here it gets this policy instead (--cloudformation-execution-policies).
# Three limits:
#   1. only the services the application uses,
#   2. S3 and IAM only on resources named after the application's stacks,
#      so a deploy cannot touch the Terraform state or the deploy role,
#   3. every role a deploy creates must carry the boundary below, so a stack
#      cannot hand out more rights than the boundary allows.
# A new stack or service in infra/ needs a line here first.
locals {
  account_id = data.aws_caller_identity.current.account_id
  app_stacks = ["kimallus-web", "kimallus-api", "kimallus-jobs"]

  # CloudFormation names resources <stack>-<id>-<random>; S3 lowercases them.
  app_role_arns   = [for s in local.app_stacks : "arn:aws:iam::${local.account_id}:role/${s}-*"]
  app_bucket_arns = flatten([for s in local.app_stacks : ["arn:aws:s3:::${s}-*", "arn:aws:s3:::${s}-*/*"]])
  cdk_assets_arns = ["arn:aws:s3:::cdk-hnb659fds-assets-${local.account_id}-*", "arn:aws:s3:::cdk-hnb659fds-assets-${local.account_id}-*/*"]
}

# The most that any role inside the application (a Lambda's role) can ever do.
data "aws_iam_policy_document" "app_boundary" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["*"]
  }

  statement {
    sid       = "AppBuckets"
    actions   = ["s3:GetObject*", "s3:PutObject*", "s3:DeleteObject*", "s3:List*", "s3:GetBucket*", "s3:AbortMultipartUpload"]
    resources = concat(local.app_bucket_arns, local.cdk_assets_arns)
  }

  statement {
    sid       = "AppTables"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"]
    resources = ["arn:aws:dynamodb:${var.region}:${local.account_id}:table/kimallus-*"]
  }

  statement {
    sid = "Distribution" # cache invalidation on deploy, and the kill switch
    actions = [
      "cloudfront:CreateInvalidation", "cloudfront:GetInvalidation",
      "cloudfront:GetDistribution", "cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution",
    ]
    resources = ["arn:aws:cloudfront::${local.account_id}:distribution/*"]
  }

  statement {
    sid       = "KillSwitch" # throttles the API to zero (infra/lambda/kill-switch.ts)
    actions   = ["lambda:PutFunctionConcurrency"]
    resources = ["arn:aws:lambda:${var.region}:${local.account_id}:function:kimallus-api-*"]
  }

  statement {
    sid       = "KillSwitchSignals"
    actions   = ["cloudwatch:GetMetricData", "sns:Publish"]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "app_boundary" {
  name        = "kimallus-app-boundary"
  description = "Permissions boundary for every role that a CDK deploy creates"
  policy      = data.aws_iam_policy_document.app_boundary.json
}

data "aws_iam_policy_document" "cdk_cfn_exec" {
  statement {
    sid = "ApplicationServices"
    actions = [
      "cloudfront:*", "lambda:*", "dynamodb:*", "logs:*",
      "cloudwatch:*", "sns:*", "scheduler:*", "events:*",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "AttachWebAcl" # the web ACL itself is in Terraform (waf.tf)
    actions   = ["wafv2:GetWebACL"]
    resources = [aws_wafv2_web_acl.site.arn]
  }

  statement {
    sid       = "AppBucketsOnly"
    actions   = ["s3:*"]
    resources = local.app_bucket_arns
  }

  statement {
    sid       = "ReadDeployAssets" # Lambda code that the deploy uploaded
    actions   = ["s3:GetObject"]
    resources = local.cdk_assets_arns
  }

  statement {
    sid       = "BootstrapVersion"
    actions   = ["ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.region}:${local.account_id}:parameter/cdk-bootstrap/*"]
  }

  statement {
    sid = "AppRolesOnlyWithBoundary"
    actions = [
      "iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy",
      "iam:DetachRolePolicy", "iam:DeleteRolePolicy", "iam:PutRolePermissionsBoundary",
    ]
    resources = local.app_role_arns

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_boundary.arn]
    }
  }

  statement {
    sid = "AppRolesManage"
    actions = [
      "iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies",
      "iam:DeleteRole", "iam:TagRole", "iam:UntagRole", "iam:UpdateAssumeRolePolicy",
    ]
    resources = local.app_role_arns
  }

  statement {
    sid       = "PassAppRolesToServices"
    actions   = ["iam:PassRole"]
    resources = local.app_role_arns

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_policy" "cdk_cfn_exec" {
  name        = "kimallus-cdk-cfn-exec"
  description = "What CloudFormation may do in a CDK deploy (replaces AdministratorAccess)"
  policy      = data.aws_iam_policy_document.cdk_cfn_exec.json
}
