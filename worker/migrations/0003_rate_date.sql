-- Date of the EUR→CZK rate locked at approval (rate_czk), shown to the guest and the host.
-- NULL = not known (reservations approved before this column existed).
ALTER TABLE reservations ADD COLUMN rate_date TEXT;
