import { Schema } from "effect"

export class Conversation extends Schema.Class<Conversation>("google-messages/Conversation")({
  /** Stable id taken from the conversation link (`/web/conversations/<id>`). */
  id: Schema.String,
  name: Schema.String,
  snippet: Schema.String,
  /** Display text of the last-activity time as shown by the web client. */
  timestamp: Schema.String,
  unread: Schema.Boolean,
}) {}

export class Message extends Schema.Class<Message>("google-messages/Message")({
  /** Zero-based position within the loaded history, oldest first. */
  index: Schema.Number,
  direction: Schema.Literals(["incoming", "outgoing"]),
  sender: Schema.String,
  text: Schema.String,
  /** Display text of the message time as shown by the web client. */
  time: Schema.String,
}) {}

export class SearchHit extends Schema.Class<SearchHit>("google-messages/SearchHit")({
  conversationId: Schema.String,
  conversationName: Schema.String,
  snippet: Schema.String,
  timestamp: Schema.String,
}) {}

/** The browser profile is not paired with a phone (QR code is shown). */
export class NotPaired extends Schema.TaggedError<NotPaired>()("NotPaired", {
  message: Schema.String,
}) {}

/** The profile exists but Chromium could not be started. */
export class BrowserLaunchError extends Schema.TaggedError<BrowserLaunchError>()(
  "BrowserLaunchError",
  { cause: Schema.Defect() },
) {}

/** A DOM element the automation depends on was not found: the web UI probably changed. */
export class SelectorNotFound extends Schema.TaggedError<SelectorNotFound>()("SelectorNotFound", {
  step: Schema.String,
  selector: Schema.String,
}) {}

export class ConversationNotFound extends Schema.TaggedError<ConversationNotFound>()(
  "ConversationNotFound",
  { query: Schema.String },
) {}

/** The query matched several conversations; the caller must disambiguate (use the id). */
export class AmbiguousConversation extends Schema.TaggedError<AmbiguousConversation>()(
  "AmbiguousConversation",
  { query: Schema.String, candidates: Schema.Array(Schema.String) },
) {}

/** The message at the requested index is not the one the user reviewed (fingerprint differs). */
export class MessageChanged extends Schema.TaggedError<MessageChanged>()("MessageChanged", {
  index: Schema.Number,
  expected: Schema.String,
}) {}

/** After deleting, a conversation other than the target disappeared from the list. */
export class UnexpectedDeletion extends Schema.TaggedError<UnexpectedDeletion>()(
  "UnexpectedDeletion",
  { missing: Schema.Array(Schema.String) },
) {}

export class MessageNotFound extends Schema.TaggedError<MessageNotFound>()("MessageNotFound", {
  index: Schema.Number,
}) {}

/** A destructive command was run without `--yes` (or `--dry-run`). */
export class DeleteNotConfirmed extends Schema.TaggedError<DeleteNotConfirmed>()(
  "DeleteNotConfirmed",
  { target: Schema.String },
) {}

export type AppError =
  | MessageChanged
  | UnexpectedDeletion
  | AmbiguousConversation
  | DeleteNotConfirmed
  | NotPaired
  | BrowserLaunchError
  | SelectorNotFound
  | ConversationNotFound
  | MessageNotFound
