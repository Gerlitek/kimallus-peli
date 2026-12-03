# Printed locally only. The ARNs go to secrets of the GitHub environment production, not the repo.
output "deploy_role_arn" {
  description = "Set as the secret AWS_DEPLOY_ROLE_ARN in the GitHub environment production."
  value       = aws_iam_role.deploy.arn
}

output "state_bucket" {
  description = "Bucket name for backend.hcl."
  value       = aws_s3_bucket.state.bucket
}

output "certificate_arn" {
  description = "ACM certificate for CloudFront (us-east-1). Input for the CDK web stack."
  value       = aws_acm_certificate.site.arn
}

output "certificate_validation" {
  description = "CNAME record to add at the DNS provider so ACM can validate and renew the certificate."
  value = [for o in aws_acm_certificate.site.domain_validation_options : {
    name  = o.resource_record_name
    type  = o.resource_record_type
    value = o.resource_record_value
  }]
}

output "cdk_cfn_exec_policy_arn" {
  description = "For `cdk bootstrap --cloudformation-execution-policies`."
  value       = aws_iam_policy.cdk_cfn_exec.arn
}

output "web_acl_arn" {
  description = "WAF web ACL for the distribution. Input for the CDK web stack and the Free plan subscription."
  value       = aws_wafv2_web_acl.site.arn
}
