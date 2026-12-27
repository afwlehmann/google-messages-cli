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

/** The browser profile is not signed in / not paired with a phone. */
export class NotPaired extends Schema.TaggedError<NotPaired>()("NotPaired", {
  message: Schema.String,
}) {}

/**
 * `--profile` points at something gm must not touch: a symlink (whose target would be chmodded
 * through), a non-directory, or a non-empty directory that is not a browser profile. Stopping
 * here protects unrelated data from being modified or adopted.
 */
export class InvalidProfile extends Schema.TaggedError<InvalidProfile>()("InvalidProfile", {
  message: Schema.String,
}) {
  override get message(): string {
    return this.message
  }
}

/** The profile exists but Chromium could not be started. */
export class BrowserLaunchError extends Schema.TaggedError<BrowserLaunchError>()(
  "BrowserLaunchError",
  { cause: Schema.Defect() },
) {}

/** A DOM element the automation depends on was not found: the web UI probably changed. */
export class SelectorNotFound extends Schema.TaggedError<SelectorNotFound>()("SelectorNotFound", {
  step: Schema.String,
  selector: Schema.String,
}) {
  override get message(): string {
    return `${this.step} (selector: ${this.selector})`
  }
}

export class ConversationNotFound extends Schema.TaggedError<ConversationNotFound>()(
  "ConversationNotFound",
  { query: Schema.String },
) {}

/**
 * Messages for web itself shows an error banner (typically: the phone is offline or the pairing
 * needs attention), so the conversation list will not load. The banner text is Google UI chrome.
 */
export class WebClientError extends Schema.TaggedError<WebClientError>()("WebClientError", {
  banner: Schema.String,
}) {
  override get message(): string {
    return `Messages for web reports a problem: "${this.banner}"`
  }
}

/** Messages for web is active in another tab/browser; taking over would displace that session. */
export class SessionInUse extends Schema.TaggedError<SessionInUse>()("SessionInUse", {
  message: Schema.String,
}) {}

/** `gm doctor` found selectors that no longer match, or the live DOM drifted from the recording. */
export class DoctorFailed extends Schema.TaggedError<DoctorFailed>()("DoctorFailed", {
  missing: Schema.Array(Schema.String),
  drift: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return (
      (this.missing.length > 0 ? `missing selectors: ${this.missing.join(", ")}` : "") +
      (this.missing.length > 0 && this.drift.length > 0 ? "; " : "") +
      (this.drift.length > 0 ? `${this.drift.length} structure differences` : "")
    )
  }
}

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

/** `gm send` was run without `--yes` (or `--dry-run`). */
export class SendNotConfirmed extends Schema.TaggedError<SendNotConfirmed>()("SendNotConfirmed", {
  target: Schema.String,
}) {}

/** The message was submitted but never showed up as a new outgoing message. */
export class SendNotVerified extends Schema.TaggedError<SendNotVerified>()("SendNotVerified", {
  conversation: Schema.String,
}) {}

/** Nothing (or only whitespace) to send. */
export class EmptyMessage extends Schema.TaggedError<EmptyMessage>()("EmptyMessage", {}) {}

/** The export file could not be written (it must not exist yet: exports never overwrite). */
export class ExportWriteError extends Schema.TaggedError<ExportWriteError>()("ExportWriteError", {
  path: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `cannot write ${this.path}: ${String(this.cause)}`
  }
}

/** `gm export` needs conversation names/ids, or `--all` (but not both). */
export class NothingToExport extends Schema.TaggedError<NothingToExport>()("NothingToExport", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason
  }
}

/** Only international phone numbers (`+49…`) can start a new chat; names are not searched. */
export class InvalidPhoneNumber extends Schema.TaggedError<InvalidPhoneNumber>()(
  "InvalidPhoneNumber",
  { input: Schema.String },
) {
  override get message(): string {
    return `${JSON.stringify(this.input)} is not an international phone number like +491701234567`
  }
}

/** Messages for web did not offer exactly the typed number as recipient; nothing was sent. */
export class RecipientNotOffered extends Schema.TaggedError<RecipientNotOffered>()(
  "RecipientNotOffered",
  { number: Schema.String },
) {
  override get message(): string {
    return `Messages for web did not offer ${this.number} as a recipient`
  }
}

/** No contacts command is configured, so there is no address book to look into. */
export class ContactsNotConfigured extends Schema.TaggedError<ContactsNotConfigured>()(
  "ContactsNotConfigured",
  {},
) {
  override get message(): string {
    return (
      "No contacts command configured: set contactsCommand in " +
      "~/.config/google-messages/config.json or GOOGLE_MESSAGES_CONTACTS_COMMAND " +
      "(a command printing name<TAB>number lines, e.g. built on khard)"
    )
  }
}

/** The configured contacts command failed or did not finish; its output is never echoed. */
export class ContactsCommandFailed extends Schema.TaggedError<ContactsCommandFailed>()(
  "ContactsCommandFailed",
  { reason: Schema.String },
) {
  override get message(): string {
    return `The contacts command failed: ${this.reason}`
  }
}

/** The name is not (exactly) in the address book; nothing was sent. */
export class ContactNotFound extends Schema.TaggedError<ContactNotFound>()("ContactNotFound", {
  name: Schema.String,
}) {
  override get message(): string {
    return (
      `No contact named exactly ${JSON.stringify(this.name)}: pass an international number ` +
      "(+49…) or the full name (see `gm contacts`)"
    )
  }
}

/** The name belongs to several numbers; pick one explicitly. */
export class AmbiguousContact extends Schema.TaggedError<AmbiguousContact>()("AmbiguousContact", {
  name: Schema.String,
  numbers: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `${JSON.stringify(this.name)} has several numbers (${this.numbers.join(", ")}): pass one of them`
  }
}

export type AppError =
  | ContactNotFound
  | AmbiguousContact
  | ContactsNotConfigured
  | ContactsCommandFailed
  | InvalidPhoneNumber
  | RecipientNotOffered
  | NothingToExport
  | ExportWriteError
  | SendNotConfirmed
  | SendNotVerified
  | EmptyMessage
  | DoctorFailed
  | SessionInUse
  | WebClientError
  | MessageChanged
  | UnexpectedDeletion
  | AmbiguousConversation
  | DeleteNotConfirmed
  | InvalidProfile
  | NotPaired
  | BrowserLaunchError
  | SelectorNotFound
  | ConversationNotFound
  | MessageNotFound
