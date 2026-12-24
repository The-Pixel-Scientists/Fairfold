# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Plans the Cloud SQL module against a mocked provider, so no Google account
# is used. Run with: tofu -chdir=infra/terraform/gcp/database test

mock_provider "google" {
  mock_resource "google_sql_database_instance" {
    defaults = {
      dns_names = [
        {
          name            = "a1b2c3d4e5f6.1a2b3c4d5e6f.europe-west2.sql.goog."
          connection_type = "PRIVATE_SERVICES_ACCESS"
          dns_scope       = "INSTANCE"
        },
      ]
    }
  }
}

variables {
  project         = "tps-test"
  name            = "tps-staging-uk"
  region          = "europe-west2"
  network         = "projects/tps-test/global/networks/tps-staging-uk"
  tier            = "db-custom-1-3840"
  operators_group = "operators@example.org"
  labels          = { environment = "staging", cell = "uk" }
}

run "host_is_the_private_services_access_name" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  assert {
    condition     = output.host == "a1b2c3d4e5f6.1a2b3c4d5e6f.europe-west2.sql.goog"
    error_message = "host must be the instance's private services access DNS name."
  }
}

run "no_private_services_access_name_fails_before_the_zone" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  override_resource {
    target = google_sql_database_instance.main
    values = {
      dns_names = [
        {
          name            = "a1b2c3d4e5f6.1a2b3c4d5e6f.europe-west2.sql.goog."
          connection_type = "PRIVATE_SERVICE_CONNECT"
          dns_scope       = "INSTANCE"
        },
      ]
    }
  }

  expect_failures = [google_dns_managed_zone.postgres]
}

run "statements_and_error_detail_are_not_logged" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  assert {
    condition = length(setintersection(
      [for f in google_sql_database_instance.main.settings[0].database_flags : "${f.name}=${f.value}"],
      ["log_min_duration_statement=-1", "log_min_error_statement=panic", "log_error_verbosity=terse"],
    )) == 3
    error_message = "Statement text and error detail must not reach the logs."
  }
}

run "a_project_with_no_groups_names_one_operator_and_the_prepare_account" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  variables {
    operators_group       = "aaron@example.org"
    operators_kind        = "user"
    admin_service_account = "tps-staging-uk-db-admin@tps-test.iam.gserviceaccount.com"
    availability_type     = "ZONAL"
  }

  assert {
    condition = (
      google_sql_user.operators.type == "CLOUD_IAM_USER" &&
      google_project_iam_member.operators_login.member == "user:aaron@example.org"
    )
    error_message = "operators_kind user must log one person in, not a group."
  }

  assert {
    condition = (
      google_sql_user.admin[0].type == "CLOUD_IAM_SERVICE_ACCOUNT" &&
      google_sql_user.admin[0].name == "tps-staging-uk-db-admin@tps-test.iam" &&
      contains(google_sql_user.admin[0].database_roles, "cloudsqlsuperuser")
    )
    error_message = "The prepare account must log in as an admin, named as Cloud SQL names a service account."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].availability_type == "ZONAL"
    error_message = "availability_type must reach the instance."
  }
}

run "a_demo_has_no_backups_and_more_connections" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  variables {
    tier                      = "db-f1-micro"
    availability_type         = "ZONAL"
    backups                   = false
    max_connections           = 60
    max_locks_per_transaction = 512
  }

  assert {
    condition = (
      google_sql_database_instance.main.settings[0].backup_configuration[0].enabled == false &&
      google_sql_database_instance.main.settings[0].backup_configuration[0].point_in_time_recovery_enabled == false
    )
    error_message = "A demo without backups must have neither backups nor point-in-time recovery."
  }

  assert {
    condition = contains(
      [for f in google_sql_database_instance.main.settings[0].database_flags : "${f.name}=${f.value}"],
      "max_connections=60",
    )
    error_message = "max_connections must be set when given."
  }

  assert {
    condition = contains(
      [for f in google_sql_database_instance.main.settings[0].database_flags : "${f.name}=${f.value}"],
      "max_locks_per_transaction=512",
    )
    error_message = "max_locks_per_transaction must be set when given."
  }
}

run "staging_keeps_the_default_connections_and_locks" {
  command = plan

  module {
    source = "../../modules/gcp-postgres"
  }

  assert {
    condition = alltrue([
      for f in google_sql_database_instance.main.settings[0].database_flags :
      !contains(["max_connections", "max_locks_per_transaction"], f.name)
    ])
    error_message = "max_connections and max_locks_per_transaction must be left alone unless given."
  }
}
