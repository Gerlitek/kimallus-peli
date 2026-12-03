# Account baseline for Kimallus. The owner runs this by hand (plan, then apply).
# CI only runs fmt and validate, without AWS credentials: the deploy role must not
# be able to change its own permissions.
terraform {
  required_version = ">= 1.10" # use_lockfile (S3 native state locking)

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Partial configuration: bucket, key, region and use_lockfile come from backend.hcl,
  # which is not in the repo. The first run uses local state (backend_override.tf),
  # see docs/architecture.md section 5.
  backend "s3" {}
}

# Workload account (kimallus): state bucket, account budget, OIDC role.
# allowed_account_ids stops a plan or apply against the wrong account.
provider "aws" {
  region              = var.region
  profile             = var.profile
  allowed_account_ids = [var.account_id]

  default_tags {
    tags = {
      project    = "kimallus"
      managed-by = "terraform"
    }
  }
}

# Management account: only the organization-wide budget (org-budget.tf).
provider "aws" {
  alias               = "management"
  region              = var.region
  profile             = var.management_profile
  allowed_account_ids = [var.management_account_id]

  default_tags {
    tags = {
      project    = "kimallus"
      managed-by = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

# Workload account in us-east-1: only the CloudFront certificate (certificate.tf).
# CloudFront needs its certificate in us-east-1, and the organization's region SCP
# denies CloudFormation there, so CDK cannot create it.
provider "aws" {
  alias               = "us_east_1"
  region              = "us-east-1"
  profile             = var.profile
  allowed_account_ids = [var.account_id]

  default_tags {
    tags = {
      project    = "kimallus"
      managed-by = "terraform"
    }
  }
}
