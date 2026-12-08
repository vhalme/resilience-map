# Exoscale SKS in Vienna (ADR 0023 decision 5): code only until there is an account and a
# decision to spend. Checked by `pnpm check:terraform` (fmt, validate), never applied in CI.
terraform {
  required_version = ">= 1.6"
  required_providers {
    exoscale = { source = "exoscale/exoscale", version = "0.78.1" }
    local    = { source = "hashicorp/local", version = "2.9.1" }
  }
  # A real environment keeps its state in a shared, encrypted backend (an Exoscale SOS
  # bucket through the S3 backend); local until then
  backend "local" {}
}

provider "exoscale" {
  key    = var.exoscale_api_key
  secret = var.exoscale_api_secret
}
