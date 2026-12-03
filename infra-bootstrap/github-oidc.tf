# GitHub Actions signs in to AWS with OIDC: short-lived credentials, no stored keys.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  # No thumbprint: AWS verifies GitHub's certificate through its own trusted CAs.
}

# Only jobs in this repo's "production" environment may assume the role.
# The environment allows only the main branch and requires the owner's approval,
# so the branch limit is enforced by GitHub, not by this condition.
locals {
  github_owner = split("/", var.github_repo)[0]
  github_name  = split("/", var.github_repo)[1]
}

data "aws_iam_policy_document" "deploy_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${local.github_owner}@${var.github_owner_id}/${local.github_name}@${var.github_repo_id}:environment:production"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "kimallus-github-deploy"
  description          = "GitHub Actions deploy role for Kimallus (production environment only)"
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust.json
  max_session_duration = 3600
}

# The role has no direct permissions to resources. It may only assume the two roles
# of `cdk bootstrap` (default qualifier hnb659fds) that a deploy needs: one uploads
# the files, the other starts CloudFormation, which does the actual changes.
# Not the lookup role: it has ReadOnlyAccess to the whole account, the Terraform
# state included. The stacks read through the deploy role instead (infra/bin/app.ts).
data "aws_iam_policy_document" "deploy_assume_cdk" {
  statement {
    actions = ["sts:AssumeRole"]
    resources = [
      for r in ["deploy-role", "file-publishing-role"] :
      "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/cdk-hnb659fds-${r}-${data.aws_caller_identity.current.account_id}-${var.region}"
    ]
  }
}

resource "aws_iam_role_policy" "deploy_assume_cdk" {
  name   = "assume-cdk-bootstrap-roles"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy_assume_cdk.json
}
