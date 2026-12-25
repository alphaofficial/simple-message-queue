Scenario: Queue defaults for VisibilityTimeout and DelaySeconds are inherited
  Given a queue created with VisibilityTimeout 60 and DelaySeconds 5
  When a message is sent without DelaySeconds and received without VisibilityTimeout
  Then the message is delayed for 5 seconds and becomes invisible for 60 seconds once received

Scenario: FIFO message group head-of-line blocking prevents out-of-order delivery
  Given a FIFO queue with messages M1 and M2 in group "g1" and M3 in group "g2"
  When Consumer A receives 1 message with VisibilityTimeout 30
  And Consumer B requests up to 10 messages
  Then Consumer A receives M1 and Consumer B receives only M3 while M1 is in flight

Scenario: FIFO 5-minute deduplication survives message deletion
  Given a FIFO queue with a message sent with MessageDeduplicationId "d1"
  When the message is received and deleted
  And a second message with MessageDeduplicationId "d1" is sent within 5 minutes
  Then SendMessage returns the original MessageId and does not enqueue a second message
