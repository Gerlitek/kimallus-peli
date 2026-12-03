# TLS certificate for the game's domain, for CloudFront (CDK web stack).
# DNS is at the web host, not Route 53: the owner adds the validation CNAME
# from `terraform output certificate_validation` by hand. ACM renews the
# certificate automatically as long as that record stays in place.
resource "aws_acm_certificate" "site" {
  provider = aws.us_east_1

  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}
