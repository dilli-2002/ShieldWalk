# Declares the minimum Terraform version and the providers this project needs.
# The AWS provider talks to the AWS API to create, update, and delete resources.
# The archive provider is used to zip up Lambda function source code before
# uploading it to AWS.
terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

# All AWS resources will be created in the region defined by the aws_region
# variable (defaults to ap-southeast-2, Sydney).
provider "aws" {
  region = var.aws_region
}
