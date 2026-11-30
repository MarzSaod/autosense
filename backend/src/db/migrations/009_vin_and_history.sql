ALTER TABLE bookings ADD COLUMN IF NOT EXISTS vin varchar(17);

CREATE INDEX IF NOT EXISTS bookings_vin_idx ON bookings (vin);
CREATE INDEX IF NOT EXISTS bookings_customer_email_lower_idx ON bookings (lower(customer_email));
