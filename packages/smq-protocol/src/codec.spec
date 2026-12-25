Scenario: Identical SQS commands decode identically from JSON 1.0 and Query Form payloads
  Given a SendMessage request with MessageBody, DelaySeconds, MessageAttributes, and FIFO fields
  When decoded via AwsJson10 and via AwsQueryXml
  Then both produce structurally equivalent SqsCommand values

Scenario: XML serializer escapes special characters without corrupting message bodies
  Given a ReceiveMessage result whose body contains XML reserved characters
  When encoded as XML 1.0
  Then all reserved characters are properly escaped and both MD5OfBody and MD5OfMessageBody are emitted
