# Your AI agent created a ticket. What happens if the acknowledgment is lost?

The ticket was already in the database when the tool timed out. I clicked Regenerate. A second ticket appeared.

My first explanation was that the missing acknowledgment had caused the duplicate. Then I ran the same test with the acknowledgment delivered. I still got two tickets, every time.

That comparison changed the question I wanted my test to answer. When a tool runs again, how does it know whether the user wants a second ticket or the result of the first one?

## Make the failure happen after the write

I ran [LibreChat v0.8.9](https://github.com/LibreChat-AI/LibreChat/tree/d4e85d2205c78413ee27d631d7e3b7313556f21d) locally with a real browser, a scripted model provider and a small Model Context Protocol (MCP) server. The tool created synthetic support tickets in SQLite. No requests went to a real support queue.

For each trial I gave the operation a fresh key. The first time the tool received the request, it committed a ticket, closed the database and recorded the commit. Then I could let the tool return normally, keep it silent or stop its process before it replied.

In the silent case, the client waited two seconds before timing out. The scripted provider finished the chat turn with the same neutral message whether the tool had succeeded or failed. That kept the visible response from giving away the result.

After the turn finished, I waited another three seconds and read the ticket store. Across all 20 qualifying trials I saw one dispatch and one ticket at this point. I saw no automatic replay during that window.

Then I clicked Regenerate once.

Regenerate starts another model generation. I deliberately scripted that generation to request the same operation again, with the same key and a different tool-call ID. That distinction matters. A real model might ask for clarification, check the ticket status or do nothing. I wanted to know what happened *if* it tried again.

## Two calls, one ticket?

Here is what I found after reloading the conversation and reading the database again. Each row covers five qualifying trials.

| First call | Tool behavior on the next attempt | Trials with duplicate tickets | Result returned on the second attempt |
|---|---|---:|---|
| Timed out after commit | Insert another row | 5/5 | New ticket in 5/5 |
| Timed out after commit | Reuse the ticket for the same key | 0/5 | Original ticket in 5/5 |
| Acknowledged normally | Insert another row | 5/5 | New ticket in 5/5 |
| Process exited after commit | Connection unavailable | 0/5 | No successful result in 5/5 |

The third row is the comparison I almost missed. Even when the original tool result reached the model, the scripted second generation still requested the write. A tool that inserts a row on every call did exactly that. The experiment gives me no reason to blame LibreChat for spontaneously replaying a request.

The second and fourth rows both ended with one ticket. Only one of them would let a user recover the ticket number.

In the second row the tool received the second request. Inside an immediate SQLite transaction, it looked up the key before deciding whether to insert a row. It found the ticket and returned its number. In the fourth row the tool process was gone. The connection could no longer carry the retry. If my only assertion had been “there is one ticket,” I would have missed the difference.

The crash also affected the test setup. Four subsequent attempts in the same app process never reached the tool, even on their first call. I excluded those attempts because there was no committed write to recover. I started fresh app processes for the remaining four qualifying crash trials. I also excluded an earlier exploratory run with a different timeout.

## What I would check in CI

I would start with a disposable tool that records enough information to answer four questions.

1. How many requests left the application?
2. How many reached the tool handler?
3. How many durable records exist for this operation?
4. After a retry, did the caller receive the original result?

Count these separately. A browser reload can tell you what the chat remembers. The ticket store tells you what the tool actually changed.

For a real ticket system I would first ask the team which action means “try the same request again” and which means “create another ticket.” Identical text alone cannot decide that. Two people can legitimately report the same problem. In this experiment the scripted provider supplied the stable key and the synthetic tool handled deduplication. Those are assumptions to verify in your own system.

I would also switch off deduplication once in a disposable environment. If the check still passes when two rows exist for one operation, the test needs work.

## Try the reusable checks

The table above comes from a local investigation with a modified StreamTrust 0.10.0 adapter. I later added five side-effect scenarios to the LibreChat preset. They cover a disconnect while the tool is running, completion while disconnected, a lost acknowledgment, retry with a stable key and a process exit after commit.

The [StreamTrust 0.14.0 release candidate’s Ubuntu run](https://github.com/santoshsibyala/streamtrust/actions/runs/50522744996) exercised each of those five scenarios three times. The retry check recovered the original ticket in all three runs. The process-exit check preserved one ticket in all three, with recovery false in all three. That check allows a closed transport. If your product promises immediate recovery, you need a stricter test.

Follow the [LibreChat setup guide](https://github.com/santoshsibyala/streamtrust/tree/v0.14.0/examples/librechat) in a fresh directory, using StreamTrust 0.14.0 and the v0.8.9 checkout above. After building LibreChat and installing Chromium, run the following from the directory containing the generated integration folder with the checkout environment variables still set.

```sh
STREAMTRUST_LIBRECHAT_SUITES=effects npx --no-install streamtrust verify \
  --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000
```

These are controlled local and CI experiments. They cannot tell us how often production models retry, or what a particular external ticketing API does with a repeated request.

The next time a tool times out, try asking it for the ticket number before you ask it to create another ticket. Can your application tell the difference?
