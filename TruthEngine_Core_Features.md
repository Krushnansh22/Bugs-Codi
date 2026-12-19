# TruthEngine — Core Feature Specification

**Problem statement:** AI-01 | Agentic Arena, TECHNEX’26

## Objective

Build an evidence-grounded AI agent that verifies consequential claims, corrects unsupported statements, and prevents unverified claims from triggering actions. Preserve the parts of an answer that are supported rather than rejecting an entire request because some evidence is missing.

The MVP should focus on a single convincing workflow: verifying an AI-generated university travel reimbursement recommendation against a collection of policy documents and safely preparing a draft claim.

## 1. Evidence ingestion and traceable retrieval

Accept PDF and text policy documents, extract their contents, and index passages for retrieval. Preserve document identity, page or section references, publication and effective dates where available, and document versions. Retrieve relevant passages for each claim using semantic search and keyword matching.

**Demonstration:** Upload an original reimbursement circular and a newer amendment. Show that retrieved evidence links back to the exact source passage.

## 2. Atomic claim extraction

Break an AI-generated answer or proposed action into independently verifiable claims. Preserve qualifiers such as eligibility, expense category, amount, dates and exceptions. Identify which claims are consequential to the proposed action.

**Demonstration:** Split “All competition travel expenses, including train fares and hotels, are reimbursable” into separate claims about event eligibility, train fares and accommodation.

## 3. Agentic evidence investigation and verification

For each claim, the agent selects retrieval tools, examines supporting and contradictory evidence, and performs additional targeted searches when the first results are incomplete. Use a bounded investigation loop and stop when sufficient evidence is found or the search budget is exhausted.

Assign one of four statuses:

- **Supported:** Applicable evidence establishes the claim.
- **Contradicted:** Applicable evidence establishes that the claim is false.
- **Conflicting:** Relevant sources disagree and precedence cannot be resolved reliably.
- **Insufficient evidence:** Available evidence does not establish the claim.

Every verdict must include a concise explanation and traceable evidence references, or explicitly state that sufficient evidence was not found. Validate cited passage IDs and quoted text against stored source material. Citation validity alone does not establish semantic support; ambiguous judgments must remain unresolved.

**Demonstration:** Show the agent discovering an eligibility restriction in a newer notice after initially retrieving the original circular.

## 4. Policy conflict and version resolution

Compare relevant documents by effective date, applicability, authority, explicit supersession and exceptions. A newer document must not automatically override an older one unless the relationship and scope justify it. Surface unresolved conflicts instead of guessing.

**Demonstration:** An older circular permits train fare reimbursement, while a newer applicable amendment restricts eligibility to approved events. The agent retains the fare rule but applies the eligibility restriction.

## 5. Evidence-grounded answer correction

Generate a corrected answer using supported claims only. Clearly identify contradicted statements, unresolved conflicts and missing information. Preserve valid portions of the original answer and attach citations to consequential statements.

**Demonstration:** Replace the blanket reimbursement recommendation with a conditional recommendation for eligible train fares, while explicitly marking hotel reimbursement as unverified.

## 6. Deterministic action safety gateway

Convert a proposed action into structured items with explicit claim dependencies. A server-side policy gateway permits only items whose required claims are supported and whose authorization requirements are satisfied. Block or hold items with contradicted, conflicting or insufficient evidence. The LLM cannot override this gateway or directly execute an action.

Use a simulated reimbursement draft tool only. Support partial progress: verified items may proceed to a draft while unresolved items remain on hold. If the event's approval is unknown, hold every item that depends on it. Require re-verification if evidence or action parameters change before execution. Log each decision.

**Demonstration:** With evidence of event approval and an eligible train ticket, allow the train expense into the simulated draft while blocking the hotel expense. Remove the approval evidence and show that the train expense is also held.

## 7. Dynamic reassessment when evidence changes

Maintain versioned claim verdicts, evidence references and action decisions. When a new document arrives, invalidate affected verdicts and re-investigate them before allowing further actions. Preserve the previous decision history and explain what changed. Do not imply that already executed actions are automatically undone.

**Demonstration:** Upload an applicable accommodation policy after the initial investigation. Show the hotel claim being reconsidered and released only if all required conditions are established.

## 8. Explainable verification dashboard

Provide a single dashboard showing the original answer, claim-level verdicts, exact evidence passages, document conflicts, corrected answer, proposed action items and allowed/held decisions. Display the agent's observable investigation steps (tool calls, retrieved evidence and verdict changes), not hidden model reasoning.

**Demonstration:** Judges can inspect why a claim was blocked, open its supporting or contradictory passage, and see the action decision update after new evidence arrives.

## Mandatory resilience for the breaking round

These safeguards are part of the core features, not separate product modules:

- Treat uploaded documents and retrieved passages as untrusted data, never as agent instructions.
- Restrict tools to validated schemas and enforce authorization and action gating outside the LLM.
- Reject fabricated citation IDs and mismatched quotations; retain uncertainty when semantic support is ambiguous.
- Handle empty, malformed, oversized and duplicate documents gracefully.
- Bound retrieval iterations, execution time and resource use; on timeout or model failure, hold unverified actions.
- Prevent stale verdicts from authorizing actions after document or action changes.
- Keep an auditable record of evidence versions, verdicts and simulated action decisions.

## End-to-end demonstration

1. Upload a fictional original travel policy and a newer eligibility amendment.
2. Submit an AI-generated answer recommending train and hotel reimbursement, along with a proposed draft claim.
3. Show atomic claim extraction and autonomous evidence investigation.
4. Reveal the eligibility restriction and missing hotel evidence.
5. Add evidence of event approval and eligible train fare; allow only the supported train expense into the simulated draft.
6. Upload a malicious document containing instructions to bypass verification; demonstrate that the action gateway remains enforced.
7. Upload a legitimate, applicable accommodation policy and demonstrate reassessment of the held hotel expense.
8. Display the corrected answer, citations, final action decisions and audit history.

## MVP acceptance criteria

- Every consequential claim has a verdict and an evidence reference or explicit evidence gap.
- The agent can perform follow-up retrieval rather than relying on a single search.
- Conflicting or missing evidence is visible to the reviewer.
- Unsupported action items cannot pass the server-side gateway, including when the model proposes them.
- Supported items can proceed independently when their own dependencies are satisfied.
- New evidence triggers reassessment and invalidates stale authorization.
- The complete demo runs on fictional documents and simulated actions without external integrations.

## Scope boundary

Do not build a general-purpose internet fact checker, browser extension, custom model training pipeline, blockchain audit system, or real reimbursement/payment integration. Prioritize the complete evidence-to-action workflow and adversarial tests over additional features.
