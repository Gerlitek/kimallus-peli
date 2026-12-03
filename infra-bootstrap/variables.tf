variable "region" {
  description = "Region for regional resources (the state bucket). Budgets and IAM are global."
  type        = string
  default     = "eu-north-1"
}

variable "profile" {
  description = "AWS CLI profile for the workload account (kimallus)."
  type        = string
  default     = "kimallus"
}

variable "management_profile" {
  description = "AWS CLI profile for the organization's management account."
  type        = string
  default     = "gerlitek-management"
}

variable "account_id" {
  description = "Workload account ID. Set in terraform.tfvars, which is not in the repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be 12 digits."
  }
}

variable "management_account_id" {
  description = "Management account ID. Set in terraform.tfvars."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.management_account_id))
    error_message = "management_account_id must be 12 digits."
  }
}

variable "other_account_ids" {
  description = "Accounts in the organization that should cost nothing (management, identity admin). Set in terraform.tfvars."
  type        = list(string)

  validation {
    condition     = length(var.other_account_ids) > 0 && alltrue([for id in var.other_account_ids : can(regex("^[0-9]{12}$", id))])
    error_message = "other_account_ids must be a non-empty list of 12-digit account IDs."
  }
}

variable "domain_name" {
  description = "The game's domain. DNS is at the web host (CNAME), not Route 53."
  type        = string
  default     = "kimallus.gerlitek.fi"
}

variable "github_repo" {
  description = "GitHub repository (owner/name) whose production environment may assume the deploy role."
  type        = string
  default     = "Gerlitek/kimallus-peli"
}

# GitHub's OIDC subject carries the immutable numeric IDs next to the names
# (repo:<owner>@<owner id>/<name>@<repo id>:...), so a renamed or re-registered
# name cannot take over the trust. Public values: `gh api repos/<owner>/<name>`.
variable "github_owner_id" {
  description = "Numeric ID of the repository owner on GitHub."
  type        = string
  default     = "263029107"
}

variable "github_repo_id" {
  description = "Numeric ID of the repository on GitHub."
  type        = string
  default     = "1467806656"
}

variable "alert_email" {
  description = "Address for budget alerts. Set in terraform.tfvars, which is not in the repo."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email must be an email address."
  }
}
