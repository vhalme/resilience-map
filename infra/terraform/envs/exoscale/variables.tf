variable "exoscale_api_key" {
  type      = string
  sensitive = true
}

variable "exoscale_api_secret" {
  type      = string
  sensitive = true
}

# Vienna: an Austrian data centre for an EU public-sector product
variable "zone" {
  type    = string
  default = "at-vie-1"
}

variable "node_count" {
  type    = number
  default = 3
}

variable "node_type" {
  type    = string
  default = "standard.medium"
}
