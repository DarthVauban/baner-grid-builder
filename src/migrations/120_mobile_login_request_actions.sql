ALTER TABLE mobile_devices
  ADD COLUMN login_request_actions_contract_version SMALLINT NOT NULL DEFAULT 0
    CHECK (login_request_actions_contract_version IN (0, 1));
