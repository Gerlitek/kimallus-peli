# Account-wide S3 Block Public Access. Every bucket already blocks public access
# itself; this is the second lock, for a bucket that some later change forgets.
# CloudFront reads the site bucket as a service (OAC), which is not public access.
resource "aws_s3_account_public_access_block" "account" {
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
