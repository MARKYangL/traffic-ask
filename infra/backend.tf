terraform {
  required_version = ">= 1.6"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.4" }
  }
  # bucket comes from -backend-config (scripts/bootstrap.sh creates it; the deploy passes its name)
  backend "s3" {
    key          = "traffic-ask.tfstate"
    region       = "us-west-2"
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { project = "traffic-ask" } }
}
