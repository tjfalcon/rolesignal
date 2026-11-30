# Live AI evidence review

On the main page, leave **Use AI review** checked, choose **Luna** (default) or **Terra**, and
select **Analyze with AI**. A completed model review is labeled **AI review completed**.
If the provider fails or source validation rejects its output, the page explicitly identifies
the rules-based fallback. A configured key alone does not trigger a model call.

Each requirement has **Discuss this item**, including supported items. Ask for the reasoning,
provide a concrete example, correct an overstatement, or identify a heading. A reply can revise
the assessment up or down, ask for clarification, or exclude an item with a visible reason.
Excluded items remain visible and can be restored. Discussions are scoped to the submitted job;
candidate clarifications do not modify or activate global profile evidence.

Choose **Dictate** in an item discussion to enter a draft by microphone. Chrome asks for
microphone permission when needed. **Stop dictation** finishes the transcript; edit it and select
**Send to AI** yourself. Dictation never automatically submits a message. Speech recognition uses
Chrome's speech service (which may process audio remotely), not an additional OpenAI model or
transcription API. Only the resulting text enters the existing discussion request.
See [Chrome's speech API documentation](https://developer.chrome.com/blog/voice-driven-web-apps-introduction-to-the-web-speech-api).

Capture stops when the discussion closes, the tab becomes hidden, the component unmounts,
another item starts dictating, or one minute elapses. Interim speech is updated without duplicating
earlier words; the existing 2,000-character message limit applies. Permission denial, unavailable
microphones, and browser speech failures leave typing available. This is draft dictation;
continuous conversational live mode is a separate future feature.

Job drafts, completed results, exclusions, item discussions and the administrator token are
stored only in expiring browser storage. Refreshing or reopening a tab restores them. Activity
renews live records; eight idle hours expires them. The editor reconnects with the restored
token and provides **Forget administrator token**. Browser storage being blocked or full does
not interrupt the in-memory workflow. No API key is stored in browser storage.

The counters distinguish supported, transferable/partial, not evidenced, and needs confirmation.
Evidence coverage is descriptive, not a calibrated fit score or interview probability. Unknown
personal constraints and explicitly excluded items do not enter its denominator. Model-generated
confidence percentages are not displayed.

## Provider and evidence boundary

`POST /v1/analyze` accepts `use_ai` (default false for API clients) and `model`.
`POST /v1/refine` accepts the original job, selected item, and bounded discussion turns.
Both routes load the selected profile's public approved evidence. Global analysis pins one
retrieval source/version for the request; an item discussion reloads the current active profile.
The provider gets that evidence snapshot, not arbitrary cross-profile records. User clarification
sources are labeled as job-local user messages; earlier assistant replies are not candidate truth.

The Responses API uses strict Pydantic output, `store=False`, low reasoning, Standard service,
a 40-second timeout, no automatic retries, and no tools. Only `gpt-6-luna` and
`gpt-6.1-terra` are accepted at both API and provider boundaries. The server rejects other models,
including values configured through `OPENAI_MODEL`. Changing a browser request cannot enable a
heavier model. `OPENAI_API_KEY` remains server-side.

At the November 30, 2026 published Standard rates, requests are bounded conservatively to a
$0.05 budget using input UTF-8 byte lengths (including schema/instructions plus framing margin)
and an output-token ceiling. Oversized inputs are rejected before sending; Terra's output ceiling
can be reduced to fit the budget. Usage-based estimates are returned with model/input/output
tokens. They exclude discounts and are not an account-wide spending limit. Rates must be reviewed
if provider pricing changes. See [Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna)
and [Terra pricing](https://developers.openai.com/api/docs/models/gpt-6.1-terra).

There are at most two concurrent model operations and twenty starts per minute **per process**.
These are instance-level controls, not a distributed rate limit. Use the API project's budget
controls for an account-level backstop; this public demo does not claim a global monthly cap.

Every extracted requirement must resolve to its original section. Every positive assessment
must cite an exact substring of the supplied evidence, with valid IDs. Personal constraints
remain unknown regardless of model claims. These checks validate provenance; semantic support
still requires evaluation and human review. Specialty gaps must not be inferred away from
generic experience or a prototype.

Validation is applied per item. If a source-backed requirement has an unverifiable citation,
its assessment becomes unknown with a visible request for discussion. Valid sibling assessments
remain intact. Non-requirement or invented source text is omitted with a source-review notice.
If there are no valid review items, the explicit rules-based fallback remains available.
The lexical fallback requires recognized skill overlap for a positive claim; generic wording
alone cannot establish an unrecognized specialty such as medical-device/GxP experience.

## Verification

Mocked contract tests cover paraphrase review, exact citations, invalid IDs/quotes, headings,
programming versus spoken language, model restrictions, budgets, failures, discussion proposals,
job-local context, and concurrent/rate limits. The interview posting is retained as a regression
fixture without employer/private candidate information. The original reviewed fit suite and
candidate fixture hashes remain unchanged.
