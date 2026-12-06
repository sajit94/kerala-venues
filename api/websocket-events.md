# Chat WebSocket events (Cloudflare build)

Connect to `wss://<your-host>/api/ws?venue=<venueId>&token=<guest token>`.
The venue is chosen by the URL. There is no separate join step: connecting joins that venue's room.
Each venue has its own Durable Object, so rooms are independent.

Client to server:
- `{"t":"msg","body":"text"}`: send a message (max 500 characters).

Server to client:
- `{"t":"presence","venueId":12,"online":7}`: sent on connect and disconnect.
- `{"t":"msg","id":101,"name":"Traveler_4821","visited":true,"body":"text","ts":1796533400000}`: a new message.
- `{"t":"removed","id":101}`: a message was hidden after reports.
- `{"t":"error","code":"PHONE_NUMBER"}`: the message was not sent. Codes: `BAD_LENGTH`, `PHONE_NUMBER`,
  `LOCATION_SHARING`, `PROMOTION`, `BLOCKED_CONTENT`, `RATE_LIMIT`, `MUTED`.

Rules: anonymous guests can chat once they hold a signed token. A bad or missing token is rejected with HTTP 401 before the
socket opens. Max 5 messages per 10 s per user per room. After 3 distinct reports a message is hidden and its author is muted for 1 hour.
