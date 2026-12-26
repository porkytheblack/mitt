From the issue tracker: "When a profile page loads, its header and sidebar both call `cache.get(id)` at the same moment, and the user service gets two requests for the same user. Concurrent calls for one user should share one request."

While you fix that, make sure a failed request is never remembered: the next `get` after a failure must ask the service again. Fix src/user-cache.js and add tests for both.
