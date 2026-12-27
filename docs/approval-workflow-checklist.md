# Approval workflow checklist

Use this checklist when reviewing a run that pauses for human approval. It complements the approval notes in the README.

## Before approving

- [ ] Confirm which agent and mission created the request.
- [ ] Read the exact action that will run after approval, not only its title.
- [ ] Check the target app, account, recipient, and any amounts or dates.
- [ ] Look for attachments, links, or records that will be created or changed.
- [ ] Reject the request if the action is broader than the mission needs.

## After approving

- [ ] Confirm the run resumed and finished with the expected result.
- [ ] Check the audit trail entry for the approval decision.
- [ ] Verify the change in the connected app when the action affects external data.
- [ ] Note any follow up task that the completed run still needs.

## When to stop and investigate

- The request names a different account or workspace than expected.
- The same approval appears repeatedly without progress.
- The result differs from the action shown at approval time.
- A credential or permission error appears after approval.

In these cases, pause the mission, keep the audit trail entry, and record the run details before retrying.
