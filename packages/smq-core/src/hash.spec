Scenario: MD5 of body matches RFC 1321 test vectors
  Given known RFC 1321 byte inputs including empty string, "abc", and multi-block payloads
  When md5_str_hex is computed
  Then the lowercase hex digest matches the RFC 1321 reference vector

Scenario: MD5 of message attributes follows AWS SQS binary wire specification
  Given a MessageAttributes map with String, Number, and Binary attributes
  When md5_of_message_attributes is computed
  Then keys are sorted lexicographically and length-prefixed with transport type bytes 1 and 2

Scenario: Content-based deduplication depends on the message body alone
  Given a FIFO queue with ContentBasedDeduplication enabled
  When two messages with the same body and different attributes are sent within 5 minutes
  Then the second send returns the first MessageId
