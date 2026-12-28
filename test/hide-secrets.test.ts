import { describe, expect, it } from 'vitest';
import { hideSecrets } from '../src/shared/hide-secrets';

describe('hideSecrets', () => {
  it.each([
    "CREATE USER bob WITH PASSWORD 'hunter2'",
    "ALTER ROLE bob ENCRYPTED PASSWORD E'hunter2';",
    "CREATE USER 'bob'@'%' IDENTIFIED BY 'hunter2'",
    "ALTER USER bob IDENTIFIED WITH mysql_native_password BY \"hunter2\"",
    "SET PASSWORD FOR 'bob'@'%' = PASSWORD('hunter2')",
    "UPDATE users SET password = 'hunter2' WHERE id = 1",
    "INSERT INTO users (name, password) VALUES ('bob', 'hunter2')",
    "SELECT dblink_connect('host=db password=hunter2')",
    "CREATE SUBSCRIPTION s CONNECTION 'postgres://bob:hunter2@db/x' PUBLICATION p",
    "CHANGE MASTER TO MASTER_PASSWORD = 'hunter2'",
    "-- password: hunter2\nSELECT 1",
    "DO $$ BEGIN ALTER ROLE bob PASSWORD 'hunter2'; END $$",
    "ALTER ROLE bob PASSWORD 'hunter2",
  ])('hides it in %s', (sql) => {
    expect(hideSecrets(sql)).not.toContain('hunter2');
    expect(hideSecrets(sql)).toContain('<hidden>');
  });

  it.each([
    "SELECT * FROM users WHERE name = 'bob'",
    "SELECT password FROM users WHERE email LIKE '%@x.test'",
    "UPDATE t SET note = 'forgot password' WHERE id = 1",
    "CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql",
    'SELECT "password" FROM "users" -- it\'s fine',
  ])('leaves %s alone', (sql) => {
    expect(hideSecrets(sql)).toBe(sql);
  });
});
