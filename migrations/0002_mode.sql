CREATE TABLE installation (
    singleton boolean PRIMARY KEY CHECK (singleton),
    local_test boolean NOT NULL
);
INSERT INTO installation
SELECT true, bool_or(issuer = 'local-test') FROM identities
WHERE issuer <> 'operator' HAVING count(*) > 0;
