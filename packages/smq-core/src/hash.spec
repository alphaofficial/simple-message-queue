Scenario: MD5 of body matches RFC 1321 test vectors
  Given known RFC 1321 byte inputs including empty string, "abc", and multi-block payloads
  When md5_str_hex is computed
  Then the lowercase hex digest matches the RFC 1321 reference vector

Scenario: MD5 of message attributes follows AWS SQS binary wire specification
  Given a MessageAttributes map with String, Number, and Binary attributes
  When md5_of_message_attributes is computed
  Then keys are sorted lexicographically and length-prefixed with transport type bytes 1 and 2

Scenario: Content-based deduplication hash is independent of attribute insertion order
  Given two messages with identical body and identical attributes inserted in opposite key orders
  When content_based_dedup_id is computed for both
  Then both produce the exact same SHA-256 hex string
