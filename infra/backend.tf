# Terraform state is stored remotely in an S3 bucket so that everyone on the
# team shares the same view of what AWS resources exist. The lock file prevents
# two people (or two CI runs) from running Terraform at the same time, which
# would corrupt the state.
terraform {
  backend "s3" {
    bucket       = "coded-by-aditya-tf-state-weihan"
    key          = "aws-terraform-ci-cd/dev/terraform.tfstate"
    region       = "ap-southeast-2"
    use_lockfile = true
  }
}

