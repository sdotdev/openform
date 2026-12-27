#![allow(clippy::redundant_closure_call)]
#![allow(clippy::needless_lifetimes)]
#![allow(clippy::match_single_binding)]
#![allow(clippy::clone_on_copy)]

#[doc = "`AbsolutePathBuf`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(transparent)]
pub struct AbsolutePathBuf(pub ::std::string::String);
impl ::std::ops::Deref for AbsolutePathBuf {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<AbsolutePathBuf> for ::std::string::String {
    fn from(value: AbsolutePathBuf) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::string::String> for AbsolutePathBuf {
    fn from(value: ::std::string::String) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for AbsolutePathBuf {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for AbsolutePathBuf {
    type Err = ::std::convert::Infallible;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.to_string()))
    }
}
#[doc = "`Account`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum Account {
    #[doc = "ApiKeyAccount"]
    #[serde(rename = "apiKey")]
    ApiKey,
    #[doc = "ChatgptAccount"]
    #[serde(rename = "chatgpt")]
    Chatgpt {
        #[serde(deserialize_with = "::std::option::Option::deserialize")]
        email: ::std::option::Option<::std::string::String>,
        #[serde(rename = "planType")]
        plan_type: PlanType,
        #[serde(
            rename = "workspaceName",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        workspace_name: ::std::option::Option<::std::string::String>,
    },
    #[doc = "AmazonBedrockAccount"]
    #[serde(rename = "amazonBedrock")]
    AmazonBedrock {
        #[serde(rename = "usesCodexManagedCredentials", default)]
        uses_codex_managed_credentials: bool,
    },
    #[doc = "GcpAccount"]
    #[serde(rename = "gcp")]
    Gcp,
}
#[doc = "`ActiveTurnNotSteerableCodexErrorInfoActiveTurnNotSteerable`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ActiveTurnNotSteerableCodexErrorInfoActiveTurnNotSteerable {
    #[serde(rename = "turnKind")]
    pub turn_kind: NonSteerableTurnKind,
}
#[doc = "`AgentMessageDelivery`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum AgentMessageDelivery {
    #[serde(rename = "async")]
    Async,
}
impl ::std::convert::TryFrom<&str> for AgentMessageDelivery {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AgentMessageDelivery {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AgentMessageDelivery {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Async => f.write_str("async"),
        }
    }
}
impl ::std::str::FromStr for AgentMessageDelivery {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "async" => Ok(Self::Async),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`AgentMessageDeltaNotification`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct AgentMessageDeltaNotification {
    pub delta: ::std::string::String,
    #[serde(rename = "itemId")]
    pub item_id: ::std::string::String,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`AgentMessageDisplay`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "mode")]
pub enum AgentMessageDisplay {
    #[serde(rename = "show")]
    Show {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        annotation: ::std::option::Option<AnswerAnnotation>,
        #[serde(rename = "trustedContacts")]
        trusted_contacts: TrustedContacts,
        version: AgentMessageDisplayVersion,
    },
    #[serde(rename = "hide")]
    Hide {
        replacement: AnswerReplacement,
        version: AgentMessageDisplayVersion,
    },
    #[serde(rename = "block")]
    Block {
        reason: BlockReason,
        version: AgentMessageDisplayVersion,
    },
}
#[doc = "`AgentMessageDisplayVersion`"]
#[derive(:: serde :: Serialize, Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct AgentMessageDisplayVersion(u8);
impl ::std::ops::Deref for AgentMessageDisplayVersion {
    type Target = u8;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<AgentMessageDisplayVersion> for u8 {
    fn from(value: AgentMessageDisplayVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<u8> for AgentMessageDisplayVersion {
    type Error = self::error::ConversionError;
    fn try_from(value: u8) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_u8].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl ::std::fmt::Display for AgentMessageDisplayVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for AgentMessageDisplayVersion {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<u8>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl<'de> ::serde::Deserialize<'de> for AgentMessageDisplayVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<u8>::deserialize(deserializer)?)
            .map_err(|e| <D::Error as ::serde::de::Error>::custom(e.to_string()))
    }
}
#[doc = "`AgentMessageModeration`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct AgentMessageModeration {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub display: ::std::option::Option<AgentMessageDisplay>,
    pub moderated: bool,
    #[serde(
        rename = "promptWellbeingResults",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub prompt_wellbeing_results: ::std::option::Option<::std::vec::Vec<PromptWellbeingResult>>,
}
#[doc = "`AgentPath`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(transparent)]
pub struct AgentPath(pub ::std::string::String);
impl ::std::ops::Deref for AgentPath {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<AgentPath> for ::std::string::String {
    fn from(value: AgentPath) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::string::String> for AgentPath {
    fn from(value: ::std::string::String) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for AgentPath {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for AgentPath {
    type Err = ::std::convert::Infallible;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.to_string()))
    }
}
#[doc = "`AnswerAnnotation`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "kind", content = "subject")]
pub enum AnswerAnnotation {
    #[serde(rename = "wellbeingHelpline")]
    WellbeingHelpline(HelplineSubject),
}
impl ::std::convert::From<HelplineSubject> for AnswerAnnotation {
    fn from(value: HelplineSubject) -> Self {
        Self::WellbeingHelpline(value)
    }
}
#[doc = "`AnswerReplacement`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum AnswerReplacement {
    #[serde(rename = "kind")]
    Kind(AnswerReplacementKind),
}
impl ::std::convert::From<AnswerReplacementKind> for AnswerReplacement {
    fn from(value: AnswerReplacementKind) -> Self {
        Self::Kind(value)
    }
}
#[doc = "`AnswerReplacementKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum AnswerReplacementKind {
    #[serde(rename = "wellbeingPromptHelpline")]
    WellbeingPromptHelpline,
}
impl ::std::convert::TryFrom<&str> for AnswerReplacementKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AnswerReplacementKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AnswerReplacementKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::WellbeingPromptHelpline => f.write_str("wellbeingPromptHelpline"),
        }
    }
}
impl ::std::str::FromStr for AnswerReplacementKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "wellbeingPromptHelpline" => Ok(Self::WellbeingPromptHelpline),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ApprovalsReviewer`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ApprovalsReviewer {
    #[serde(rename = "user")]
    User,
    #[serde(rename = "auto_review")]
    AutoReview,
    #[serde(rename = "guardian_subagent")]
    GuardianSubagent,
}
impl ::std::convert::TryFrom<&str> for ApprovalsReviewer {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ApprovalsReviewer {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ApprovalsReviewer {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::User => f.write_str("user"),
            Self::AutoReview => f.write_str("auto_review"),
            Self::GuardianSubagent => f.write_str("guardian_subagent"),
        }
    }
}
impl ::std::str::FromStr for ApprovalsReviewer {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "user" => Ok(Self::User),
            "auto_review" => Ok(Self::AutoReview),
            "guardian_subagent" => Ok(Self::GuardianSubagent),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`AskForApproval`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum AskForApproval {
    #[serde(rename = "untrusted")]
    Untrusted,
    #[serde(rename = "on-request")]
    OnRequest,
    #[serde(rename = "never")]
    Never,
    #[serde(rename = "granular")]
    Granular {
        mcp_elicitations: bool,
        #[serde(default)]
        request_permissions: bool,
        rules: bool,
        sandbox_approval: bool,
        #[serde(default)]
        skill_approval: bool,
    },
}
#[doc = "`AsyncUserInputQuestion`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(deny_unknown_fields)]
pub struct AsyncUserInputQuestion {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub options: ::std::option::Option<::std::vec::Vec<::std::string::String>>,
    pub title: ::std::string::String,
}
#[doc = "`BlockReason`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "kind")]
pub enum BlockReason {
    #[serde(rename = "protection")]
    Protection {
        #[serde(rename = "protectionType")]
        protection_type: ::std::string::String,
    },
    #[doc = "KindBlockReason"]
    #[serde(rename = "cyber")]
    Cyber {
        #[serde(
            rename = "trustedAccess",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        trusted_access: ::std::option::Option<bool>,
    },
}
#[doc = "`ByteRange`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ByteRange {
    pub end: u32,
    pub start: u32,
}
#[doc = "`ClientInfo`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ClientInfo {
    pub name: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub title: ::std::option::Option<::std::string::String>,
    pub version: ::std::string::String,
}
#[doc = "`CodexErrorInfo`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
#[serde(untagged, deny_unknown_fields)]
pub enum CodexErrorInfo {
    Variant0(CodexErrorInfoVariant0),
    Variant1(CodexErrorInfoVariant1),
    Variant2 {
        #[serde(rename = "httpConnectionFailed")]
        http_connection_failed: HttpConnectionFailedCodexErrorInfoHttpConnectionFailed,
    },
    Variant3 {
        #[serde(rename = "responseStreamConnectionFailed")]
        response_stream_connection_failed:
            ResponseStreamConnectionFailedCodexErrorInfoResponseStreamConnectionFailed,
    },
    Variant4 {
        #[serde(rename = "responseStreamDisconnected")]
        response_stream_disconnected:
            ResponseStreamDisconnectedCodexErrorInfoResponseStreamDisconnected,
    },
    Variant5 {
        #[serde(rename = "responseTooManyFailedAttempts")]
        response_too_many_failed_attempts:
            ResponseTooManyFailedAttemptsCodexErrorInfoResponseTooManyFailedAttempts,
    },
    Variant6 {
        #[serde(rename = "activeTurnNotSteerable")]
        active_turn_not_steerable: ActiveTurnNotSteerableCodexErrorInfoActiveTurnNotSteerable,
    },
    Variant7(CodexErrorInfoVariant7),
}
impl ::std::convert::From<CodexErrorInfoVariant0> for CodexErrorInfo {
    fn from(value: CodexErrorInfoVariant0) -> Self {
        Self::Variant0(value)
    }
}
impl ::std::convert::From<CodexErrorInfoVariant1> for CodexErrorInfo {
    fn from(value: CodexErrorInfoVariant1) -> Self {
        Self::Variant1(value)
    }
}
impl ::std::convert::From<CodexErrorInfoVariant7> for CodexErrorInfo {
    fn from(value: CodexErrorInfoVariant7) -> Self {
        Self::Variant7(value)
    }
}
#[doc = "`CodexErrorInfoVariant0`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CodexErrorInfoVariant0 {
    #[serde(rename = "contextWindowExceeded")]
    ContextWindowExceeded,
    #[serde(rename = "sessionBudgetExceeded")]
    SessionBudgetExceeded,
    #[serde(rename = "usageLimitExceeded")]
    UsageLimitExceeded,
    #[serde(rename = "apiKeySpendLimitExceeded")]
    ApiKeySpendLimitExceeded,
    #[serde(rename = "projectSpendLimitExceeded")]
    ProjectSpendLimitExceeded,
    #[serde(rename = "organizationSpendLimitExceeded")]
    OrganizationSpendLimitExceeded,
    #[serde(rename = "gatewaySpendLimitExceeded")]
    GatewaySpendLimitExceeded,
    #[serde(rename = "rateLimitExceeded")]
    RateLimitExceeded,
    #[serde(rename = "flexUnavailable")]
    FlexUnavailable,
    #[serde(rename = "serverOverloaded")]
    ServerOverloaded,
    #[serde(rename = "modelNotFound")]
    ModelNotFound,
    #[serde(rename = "policyCapacityUnavailable")]
    PolicyCapacityUnavailable,
    #[serde(rename = "cyberPolicy")]
    CyberPolicy,
    #[serde(rename = "bioPolicy")]
    BioPolicy,
    #[serde(rename = "misalignmentPolicyViolation")]
    MisalignmentPolicyViolation,
    #[serde(rename = "tooManyDenials")]
    TooManyDenials,
    #[serde(rename = "internalServerError")]
    InternalServerError,
    #[serde(rename = "unauthorized")]
    Unauthorized,
    #[serde(rename = "badRequest")]
    BadRequest,
    #[serde(rename = "threadRollbackFailed")]
    ThreadRollbackFailed,
    #[serde(rename = "sandboxError")]
    SandboxError,
    #[serde(rename = "other")]
    Other,
}
impl ::std::convert::TryFrom<&str> for CodexErrorInfoVariant0 {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CodexErrorInfoVariant0 {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CodexErrorInfoVariant0 {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ContextWindowExceeded => f.write_str("contextWindowExceeded"),
            Self::SessionBudgetExceeded => f.write_str("sessionBudgetExceeded"),
            Self::UsageLimitExceeded => f.write_str("usageLimitExceeded"),
            Self::ApiKeySpendLimitExceeded => f.write_str("apiKeySpendLimitExceeded"),
            Self::ProjectSpendLimitExceeded => f.write_str("projectSpendLimitExceeded"),
            Self::OrganizationSpendLimitExceeded => f.write_str("organizationSpendLimitExceeded"),
            Self::GatewaySpendLimitExceeded => f.write_str("gatewaySpendLimitExceeded"),
            Self::RateLimitExceeded => f.write_str("rateLimitExceeded"),
            Self::FlexUnavailable => f.write_str("flexUnavailable"),
            Self::ServerOverloaded => f.write_str("serverOverloaded"),
            Self::ModelNotFound => f.write_str("modelNotFound"),
            Self::PolicyCapacityUnavailable => f.write_str("policyCapacityUnavailable"),
            Self::CyberPolicy => f.write_str("cyberPolicy"),
            Self::BioPolicy => f.write_str("bioPolicy"),
            Self::MisalignmentPolicyViolation => f.write_str("misalignmentPolicyViolation"),
            Self::TooManyDenials => f.write_str("tooManyDenials"),
            Self::InternalServerError => f.write_str("internalServerError"),
            Self::Unauthorized => f.write_str("unauthorized"),
            Self::BadRequest => f.write_str("badRequest"),
            Self::ThreadRollbackFailed => f.write_str("threadRollbackFailed"),
            Self::SandboxError => f.write_str("sandboxError"),
            Self::Other => f.write_str("other"),
        }
    }
}
impl ::std::str::FromStr for CodexErrorInfoVariant0 {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "contextWindowExceeded" => Ok(Self::ContextWindowExceeded),
            "sessionBudgetExceeded" => Ok(Self::SessionBudgetExceeded),
            "usageLimitExceeded" => Ok(Self::UsageLimitExceeded),
            "apiKeySpendLimitExceeded" => Ok(Self::ApiKeySpendLimitExceeded),
            "projectSpendLimitExceeded" => Ok(Self::ProjectSpendLimitExceeded),
            "organizationSpendLimitExceeded" => Ok(Self::OrganizationSpendLimitExceeded),
            "gatewaySpendLimitExceeded" => Ok(Self::GatewaySpendLimitExceeded),
            "rateLimitExceeded" => Ok(Self::RateLimitExceeded),
            "flexUnavailable" => Ok(Self::FlexUnavailable),
            "serverOverloaded" => Ok(Self::ServerOverloaded),
            "modelNotFound" => Ok(Self::ModelNotFound),
            "policyCapacityUnavailable" => Ok(Self::PolicyCapacityUnavailable),
            "cyberPolicy" => Ok(Self::CyberPolicy),
            "bioPolicy" => Ok(Self::BioPolicy),
            "misalignmentPolicyViolation" => Ok(Self::MisalignmentPolicyViolation),
            "tooManyDenials" => Ok(Self::TooManyDenials),
            "internalServerError" => Ok(Self::InternalServerError),
            "unauthorized" => Ok(Self::Unauthorized),
            "badRequest" => Ok(Self::BadRequest),
            "threadRollbackFailed" => Ok(Self::ThreadRollbackFailed),
            "sandboxError" => Ok(Self::SandboxError),
            "other" => Ok(Self::Other),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CodexErrorInfoVariant1`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CodexErrorInfoVariant1 {
    #[serde(rename = "inferenceHookDenied")]
    InferenceHookDenied,
}
impl ::std::convert::TryFrom<&str> for CodexErrorInfoVariant1 {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CodexErrorInfoVariant1 {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CodexErrorInfoVariant1 {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InferenceHookDenied => f.write_str("inferenceHookDenied"),
        }
    }
}
impl ::std::str::FromStr for CodexErrorInfoVariant1 {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inferenceHookDenied" => Ok(Self::InferenceHookDenied),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CodexErrorInfoVariant7`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
#[serde(untagged)]
pub enum CodexErrorInfoVariant7 {
    String(::std::string::String),
    Object(::serde_json::Map<::std::string::String, ::serde_json::Value>),
}
impl ::std::convert::From<::serde_json::Map<::std::string::String, ::serde_json::Value>>
    for CodexErrorInfoVariant7
{
    fn from(value: ::serde_json::Map<::std::string::String, ::serde_json::Value>) -> Self {
        Self::Object(value)
    }
}
#[doc = "`CollabAgentState`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct CollabAgentState {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub message: ::std::option::Option<::std::string::String>,
    pub status: CollabAgentStatus,
}
#[doc = "`CollabAgentStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CollabAgentStatus {
    #[serde(rename = "pendingInit")]
    PendingInit,
    #[serde(rename = "running")]
    Running,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "errored")]
    Errored,
    #[serde(rename = "shutdown")]
    Shutdown,
    #[serde(rename = "notFound")]
    NotFound,
}
impl ::std::convert::TryFrom<&str> for CollabAgentStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CollabAgentStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CollabAgentStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::PendingInit => f.write_str("pendingInit"),
            Self::Running => f.write_str("running"),
            Self::Interrupted => f.write_str("interrupted"),
            Self::Completed => f.write_str("completed"),
            Self::Errored => f.write_str("errored"),
            Self::Shutdown => f.write_str("shutdown"),
            Self::NotFound => f.write_str("notFound"),
        }
    }
}
impl ::std::str::FromStr for CollabAgentStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "pendingInit" => Ok(Self::PendingInit),
            "running" => Ok(Self::Running),
            "interrupted" => Ok(Self::Interrupted),
            "completed" => Ok(Self::Completed),
            "errored" => Ok(Self::Errored),
            "shutdown" => Ok(Self::Shutdown),
            "notFound" => Ok(Self::NotFound),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CollabAgentTool`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CollabAgentTool {
    #[serde(rename = "spawnAgent")]
    SpawnAgent,
    #[serde(rename = "sendInput")]
    SendInput,
    #[serde(rename = "resumeAgent")]
    ResumeAgent,
    #[serde(rename = "wait")]
    Wait,
    #[serde(rename = "closeAgent")]
    CloseAgent,
    #[serde(rename = "sendMessage")]
    SendMessage,
    #[serde(rename = "followupTask")]
    FollowupTask,
    #[serde(rename = "interruptAgent")]
    InterruptAgent,
    #[serde(rename = "listAgents")]
    ListAgents,
}
impl ::std::convert::TryFrom<&str> for CollabAgentTool {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CollabAgentTool {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CollabAgentTool {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SpawnAgent => f.write_str("spawnAgent"),
            Self::SendInput => f.write_str("sendInput"),
            Self::ResumeAgent => f.write_str("resumeAgent"),
            Self::Wait => f.write_str("wait"),
            Self::CloseAgent => f.write_str("closeAgent"),
            Self::SendMessage => f.write_str("sendMessage"),
            Self::FollowupTask => f.write_str("followupTask"),
            Self::InterruptAgent => f.write_str("interruptAgent"),
            Self::ListAgents => f.write_str("listAgents"),
        }
    }
}
impl ::std::str::FromStr for CollabAgentTool {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "spawnAgent" => Ok(Self::SpawnAgent),
            "sendInput" => Ok(Self::SendInput),
            "resumeAgent" => Ok(Self::ResumeAgent),
            "wait" => Ok(Self::Wait),
            "closeAgent" => Ok(Self::CloseAgent),
            "sendMessage" => Ok(Self::SendMessage),
            "followupTask" => Ok(Self::FollowupTask),
            "interruptAgent" => Ok(Self::InterruptAgent),
            "listAgents" => Ok(Self::ListAgents),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CollabAgentToolCallStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CollabAgentToolCallStatus {
    #[serde(rename = "inProgress")]
    InProgress,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
}
impl ::std::convert::TryFrom<&str> for CollabAgentToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CollabAgentToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CollabAgentToolCallStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InProgress => f.write_str("inProgress"),
            Self::Completed => f.write_str("completed"),
            Self::Failed => f.write_str("failed"),
            Self::Interrupted => f.write_str("interrupted"),
        }
    }
}
impl ::std::str::FromStr for CollabAgentToolCallStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inProgress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "interrupted" => Ok(Self::Interrupted),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CollaborationMode`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct CollaborationMode {
    pub mode: ModeKind,
    pub settings: Settings,
}
#[doc = "`CommandAction`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum CommandAction {
    #[doc = "ReadCommandAction"]
    #[serde(rename = "read")]
    Read {
        command: ::std::string::String,
        name: ::std::string::String,
        path: LegacyAppPathString,
    },
    #[doc = "ListFilesCommandAction"]
    #[serde(rename = "listFiles")]
    ListFiles {
        command: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        path: ::std::option::Option<::std::string::String>,
    },
    #[doc = "SearchCommandAction"]
    #[serde(rename = "search")]
    Search {
        command: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        path: ::std::option::Option<::std::string::String>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        query: ::std::option::Option<::std::string::String>,
    },
    #[doc = "UnknownCommandAction"]
    #[serde(rename = "unknown")]
    Unknown { command: ::std::string::String },
}
#[doc = "`CommandExecutionApprovalDecision`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CommandExecutionApprovalDecision {
    #[serde(rename = "accept")]
    Accept,
    #[serde(rename = "acceptForSession")]
    AcceptForSession,
    #[serde(rename = "acceptWithExecpolicyAmendment")]
    AcceptWithExecpolicyAmendment {
        execpolicy_amendment: ::std::vec::Vec<::std::string::String>,
    },
    #[serde(rename = "applyNetworkPolicyAmendment")]
    ApplyNetworkPolicyAmendment {
        network_policy_amendment: NetworkPolicyAmendment,
    },
    #[serde(rename = "decline")]
    Decline,
    #[serde(rename = "cancel")]
    Cancel,
}
#[doc = "`CommandExecutionApprovalKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CommandExecutionApprovalKind {
    #[serde(rename = "command")]
    Command,
    #[serde(rename = "writeStdin")]
    WriteStdin,
    #[serde(rename = "humanCommand")]
    HumanCommand,
}
impl ::std::convert::TryFrom<&str> for CommandExecutionApprovalKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CommandExecutionApprovalKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CommandExecutionApprovalKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Command => f.write_str("command"),
            Self::WriteStdin => f.write_str("writeStdin"),
            Self::HumanCommand => f.write_str("humanCommand"),
        }
    }
}
impl ::std::str::FromStr for CommandExecutionApprovalKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "command" => Ok(Self::Command),
            "writeStdin" => Ok(Self::WriteStdin),
            "humanCommand" => Ok(Self::HumanCommand),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CommandExecutionOutputDeltaNotification`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct CommandExecutionOutputDeltaNotification {
    pub delta: ::std::string::String,
    #[serde(rename = "itemId")]
    pub item_id: ::std::string::String,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`CommandExecutionRequestApprovalParams`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct CommandExecutionRequestApprovalParams {
    #[serde(
        rename = "approvalId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approval_id: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub command: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "commandActions",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub command_actions: ::std::option::Option<::std::vec::Vec<CommandAction>>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub cwd: ::std::option::Option<LegacyAppPathString>,
    #[serde(
        rename = "environmentId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub environment_id: ::std::option::Option<::std::string::String>,
    #[serde(rename = "itemId")]
    pub item_id: ::std::string::String,
    #[serde(default = "defaults::command_execution_request_approval_params_kind")]
    pub kind: CommandExecutionApprovalKind,
    #[serde(
        rename = "networkApprovalContext",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub network_approval_context: ::std::option::Option<NetworkApprovalContext>,
    #[serde(
        rename = "proposedExecpolicyAmendment",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub proposed_execpolicy_amendment:
        ::std::option::Option<::std::vec::Vec<::std::string::String>>,
    #[serde(
        rename = "proposedNetworkPolicyAmendments",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub proposed_network_policy_amendments:
        ::std::option::Option<::std::vec::Vec<NetworkPolicyAmendment>>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub reason: ::std::option::Option<::std::string::String>,
    #[serde(rename = "startedAtMs")]
    pub started_at_ms: i64,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`CommandExecutionRequestApprovalResponse`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct CommandExecutionRequestApprovalResponse {
    pub decision: CommandExecutionApprovalDecision,
}
#[doc = "`CommandExecutionSource`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CommandExecutionSource {
    #[serde(rename = "agent")]
    Agent,
    #[serde(rename = "userShell")]
    UserShell,
    #[serde(rename = "unifiedExecStartup")]
    UnifiedExecStartup,
    #[serde(rename = "unifiedExecInteraction")]
    UnifiedExecInteraction,
}
impl ::std::convert::TryFrom<&str> for CommandExecutionSource {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CommandExecutionSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CommandExecutionSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Agent => f.write_str("agent"),
            Self::UserShell => f.write_str("userShell"),
            Self::UnifiedExecStartup => f.write_str("unifiedExecStartup"),
            Self::UnifiedExecInteraction => f.write_str("unifiedExecInteraction"),
        }
    }
}
impl ::std::str::FromStr for CommandExecutionSource {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "agent" => Ok(Self::Agent),
            "userShell" => Ok(Self::UserShell),
            "unifiedExecStartup" => Ok(Self::UnifiedExecStartup),
            "unifiedExecInteraction" => Ok(Self::UnifiedExecInteraction),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`CommandExecutionStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum CommandExecutionStatus {
    #[serde(rename = "inProgress")]
    InProgress,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "declined")]
    Declined,
}
impl ::std::convert::TryFrom<&str> for CommandExecutionStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CommandExecutionStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CommandExecutionStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InProgress => f.write_str("inProgress"),
            Self::Completed => f.write_str("completed"),
            Self::Failed => f.write_str("failed"),
            Self::Declined => f.write_str("declined"),
        }
    }
}
impl ::std::str::FromStr for CommandExecutionStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inProgress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "declined" => Ok(Self::Declined),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`DynamicToolCallOutputContentItem`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum DynamicToolCallOutputContentItem {
    #[doc = "InputTextDynamicToolCallOutputContentItem"]
    #[serde(rename = "inputText")]
    InputText { text: ::std::string::String },
    #[doc = "InputImageDynamicToolCallOutputContentItem"]
    #[serde(rename = "inputImage")]
    InputImage {
        #[serde(rename = "imageUrl")]
        image_url: ::std::string::String,
    },
    #[doc = "InputAudioDynamicToolCallOutputContentItem"]
    #[serde(rename = "inputAudio")]
    InputAudio {
        #[serde(rename = "audioUrl")]
        audio_url: ::std::string::String,
    },
}
#[doc = "`DynamicToolCallStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum DynamicToolCallStatus {
    #[serde(rename = "inProgress")]
    InProgress,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
}
impl ::std::convert::TryFrom<&str> for DynamicToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DynamicToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for DynamicToolCallStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InProgress => f.write_str("inProgress"),
            Self::Completed => f.write_str("completed"),
            Self::Failed => f.write_str("failed"),
        }
    }
}
impl ::std::str::FromStr for DynamicToolCallStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inProgress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ErrorNotification`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
pub struct ErrorNotification {
    pub error: TurnError,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
    #[serde(rename = "willRetry")]
    pub will_retry: bool,
}
#[doc = "`FileChangeApprovalDecision`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum FileChangeApprovalDecision {
    #[serde(rename = "accept")]
    Accept,
    #[serde(rename = "acceptForSession")]
    AcceptForSession,
    #[serde(rename = "decline")]
    Decline,
    #[serde(rename = "cancel")]
    Cancel,
}
impl ::std::convert::TryFrom<&str> for FileChangeApprovalDecision {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FileChangeApprovalDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for FileChangeApprovalDecision {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Accept => f.write_str("accept"),
            Self::AcceptForSession => f.write_str("acceptForSession"),
            Self::Decline => f.write_str("decline"),
            Self::Cancel => f.write_str("cancel"),
        }
    }
}
impl ::std::str::FromStr for FileChangeApprovalDecision {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "accept" => Ok(Self::Accept),
            "acceptForSession" => Ok(Self::AcceptForSession),
            "decline" => Ok(Self::Decline),
            "cancel" => Ok(Self::Cancel),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`FileChangeRequestApprovalParams`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct FileChangeRequestApprovalParams {
    #[serde(
        rename = "grantRoot",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub grant_root: ::std::option::Option<::std::string::String>,
    #[serde(rename = "itemId")]
    pub item_id: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub reason: ::std::option::Option<::std::string::String>,
    #[serde(rename = "startedAtMs")]
    pub started_at_ms: i64,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`FileChangeRequestApprovalResponse`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct FileChangeRequestApprovalResponse {
    pub decision: FileChangeApprovalDecision,
}
#[doc = "`FileUpdateChange`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct FileUpdateChange {
    pub diff: ::std::string::String,
    pub kind: PatchChangeKind,
    pub path: ::std::string::String,
}
#[doc = "`FunctionCallOutputBody`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(untagged)]
pub enum FunctionCallOutputBody {
    String(::std::string::String),
    Array(::std::vec::Vec<FunctionCallOutputContentItem>),
}
impl ::std::convert::From<::std::vec::Vec<FunctionCallOutputContentItem>>
    for FunctionCallOutputBody
{
    fn from(value: ::std::vec::Vec<FunctionCallOutputContentItem>) -> Self {
        Self::Array(value)
    }
}
#[doc = "`FunctionCallOutputContentItem`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum FunctionCallOutputContentItem {
    #[doc = "InputTextFunctionCallOutputContentItem"]
    #[serde(rename = "input_text")]
    InputText { text: ::std::string::String },
    #[doc = "InputImageFunctionCallOutputContentItem"]
    #[serde(rename = "input_image")]
    InputImage {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        detail: ::std::option::Option<ImageDetail>,
    },
    #[doc = "InputAudioFunctionCallOutputContentItem"]
    #[serde(rename = "input_audio")]
    InputAudio,
    #[doc = "EncryptedContentFunctionCallOutputContentItem"]
    #[serde(rename = "encrypted_content")]
    EncryptedContent {
        encrypted_content: ::std::string::String,
    },
}
#[doc = "`FunctionCallOutputKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum FunctionCallOutputKind {
    #[serde(rename = "toolResult")]
    ToolResult,
    #[serde(rename = "delegation")]
    Delegation,
    #[serde(rename = "automation")]
    Automation,
}
impl ::std::convert::TryFrom<&str> for FunctionCallOutputKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FunctionCallOutputKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for FunctionCallOutputKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ToolResult => f.write_str("toolResult"),
            Self::Delegation => f.write_str("delegation"),
            Self::Automation => f.write_str("automation"),
        }
    }
}
impl ::std::str::FromStr for FunctionCallOutputKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "toolResult" => Ok(Self::ToolResult),
            "delegation" => Ok(Self::Delegation),
            "automation" => Ok(Self::Automation),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`GetAccountResponse`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct GetAccountResponse {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub account: ::std::option::Option<Account>,
    #[serde(rename = "requiresOpenaiAuth")]
    pub requires_openai_auth: bool,
    #[serde(
        rename = "userId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub user_id: ::std::option::Option<::std::string::String>,
}
#[doc = "`GitInfo`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct GitInfo {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub branch: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "originUrl",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub origin_url: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub sha: ::std::option::Option<::std::string::String>,
}
#[doc = "`HelplineSubject`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum HelplineSubject {
    #[serde(rename = "answer")]
    Answer,
    #[serde(rename = "prompt")]
    Prompt,
}
impl ::std::convert::TryFrom<&str> for HelplineSubject {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for HelplineSubject {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for HelplineSubject {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Answer => f.write_str("answer"),
            Self::Prompt => f.write_str("prompt"),
        }
    }
}
impl ::std::str::FromStr for HelplineSubject {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "answer" => Ok(Self::Answer),
            "prompt" => Ok(Self::Prompt),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`HookPromptFragment`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct HookPromptFragment {
    #[serde(rename = "hookRunId")]
    pub hook_run_id: ::std::string::String,
    pub text: ::std::string::String,
}
#[doc = "`HttpConnectionFailedCodexErrorInfoHttpConnectionFailed`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct HttpConnectionFailedCodexErrorInfoHttpConnectionFailed {
    #[serde(
        rename = "httpStatusCode",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub http_status_code: ::std::option::Option<u16>,
}
#[doc = "`ImageDetail`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ImageDetail {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "low")]
    Low,
    #[serde(rename = "high")]
    High,
    #[serde(rename = "original")]
    Original,
}
impl ::std::convert::TryFrom<&str> for ImageDetail {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ImageDetail {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ImageDetail {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Auto => f.write_str("auto"),
            Self::Low => f.write_str("low"),
            Self::High => f.write_str("high"),
            Self::Original => f.write_str("original"),
        }
    }
}
impl ::std::str::FromStr for ImageDetail {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "auto" => Ok(Self::Auto),
            "low" => Ok(Self::Low),
            "high" => Ok(Self::High),
            "original" => Ok(Self::Original),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ImageGenerationFailure`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum ImageGenerationFailure {
    #[doc = "UsageLimitExceededImageGenerationFailure"]
    #[serde(rename = "usageLimitExceeded")]
    UsageLimitExceeded {
        #[serde(rename = "limitId")]
        limit_id: ::std::string::String,
        #[serde(
            rename = "resetsAt",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        resets_at: ::std::option::Option<i64>,
    },
}
#[doc = "`ImageGenerationInputImage`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ImageGenerationInputImage {
    pub path: LegacyAppPathString,
    pub sha256: ::std::string::String,
}
#[doc = "`InitializeCapabilities`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Default, Eq, PartialEq)]
pub struct InitializeCapabilities {
    #[serde(rename = "experimentalApi", default)]
    pub experimental_api: bool,
    #[serde(
        rename = "explicitGatewayOauth",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub explicit_gateway_oauth: ::std::option::Option<bool>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub extensions:
        ::std::option::Option<::serde_json::Map<::std::string::String, ::serde_json::Value>>,
    #[serde(
        rename = "mcpServerOpenaiFormElicitation",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub mcp_server_openai_form_elicitation: ::std::option::Option<bool>,
    #[serde(
        rename = "optOutNotificationMethods",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub opt_out_notification_methods: ::std::option::Option<::std::vec::Vec<::std::string::String>>,
    #[serde(rename = "requestAttestation", default)]
    pub request_attestation: bool,
    #[serde(
        rename = "requiredHumanApproval",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub required_human_approval: ::std::option::Option<bool>,
}
#[doc = "`InitializeParams`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
pub struct InitializeParams {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub capabilities: ::std::option::Option<InitializeCapabilities>,
    #[serde(rename = "clientInfo")]
    pub client_info: ClientInfo,
}
#[doc = "`InitializeResponse`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct InitializeResponse {
    #[serde(rename = "codexHome")]
    pub codex_home: AbsolutePathBuf,
    #[serde(rename = "platformFamily")]
    pub platform_family: ::std::string::String,
    #[serde(rename = "platformOs")]
    pub platform_os: ::std::string::String,
    #[serde(rename = "userAgent")]
    pub user_agent: ::std::string::String,
}
#[doc = "`ItemCompletedNotification`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct ItemCompletedNotification {
    #[serde(rename = "completedAtMs")]
    pub completed_at_ms: i64,
    #[serde(
        rename = "contentTokenCount",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub content_token_count: ::std::option::Option<u64>,
    pub item: ThreadItem,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`ItemStartedNotification`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct ItemStartedNotification {
    pub item: ThreadItem,
    #[serde(rename = "startedAtMs")]
    pub started_at_ms: i64,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`LegacyAppPathString`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(transparent)]
pub struct LegacyAppPathString(pub ::std::string::String);
impl ::std::ops::Deref for LegacyAppPathString {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<LegacyAppPathString> for ::std::string::String {
    fn from(value: LegacyAppPathString) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::string::String> for LegacyAppPathString {
    fn from(value: ::std::string::String) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for LegacyAppPathString {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for LegacyAppPathString {
    type Err = ::std::convert::Infallible;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.to_string()))
    }
}
#[doc = "`McpAppDisplayMode`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum McpAppDisplayMode {
    #[serde(rename = "inline")]
    Inline,
    #[serde(rename = "fullscreen")]
    Fullscreen,
}
impl ::std::convert::TryFrom<&str> for McpAppDisplayMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for McpAppDisplayMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for McpAppDisplayMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Inline => f.write_str("inline"),
            Self::Fullscreen => f.write_str("fullscreen"),
        }
    }
}
impl ::std::str::FromStr for McpAppDisplayMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inline" => Ok(Self::Inline),
            "fullscreen" => Ok(Self::Fullscreen),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`McpAppUi`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct McpAppUi {
    #[serde(rename = "preferredModelDisplayMode")]
    pub preferred_model_display_mode: McpAppDisplayMode,
    #[serde(rename = "resourceUri")]
    pub resource_uri: ::std::string::String,
}
#[doc = "`McpToolCallAppContext`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct McpToolCallAppContext {
    #[serde(
        rename = "actionName",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub action_name: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "appName",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub app_name: ::std::option::Option<::std::string::String>,
    #[serde(rename = "connectorId")]
    pub connector_id: ::std::string::String,
    #[serde(
        rename = "linkId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub link_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "resourceUri",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub resource_uri: ::std::option::Option<::std::string::String>,
}
#[doc = "`McpToolCallError`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct McpToolCallError {
    pub message: ::std::string::String,
}
#[doc = "`McpToolCallResult`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, Hash, PartialEq)]
pub struct McpToolCallResult {
    pub content: ::std::vec::Vec<::serde_json::Value>,
    #[serde(
        rename = "_meta",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub meta: ::std::option::Option<::serde_json::Value>,
    #[serde(
        rename = "structuredContent",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub structured_content: ::std::option::Option<::serde_json::Value>,
}
#[doc = "`McpToolCallStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum McpToolCallStatus {
    #[serde(rename = "inProgress")]
    InProgress,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
}
impl ::std::convert::TryFrom<&str> for McpToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for McpToolCallStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for McpToolCallStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InProgress => f.write_str("inProgress"),
            Self::Completed => f.write_str("completed"),
            Self::Failed => f.write_str("failed"),
        }
    }
}
impl ::std::str::FromStr for McpToolCallStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inProgress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`MemoryCitation`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct MemoryCitation {
    pub entries: ::std::vec::Vec<MemoryCitationEntry>,
    #[serde(rename = "threadIds")]
    pub thread_ids: ::std::vec::Vec<::std::string::String>,
}
#[doc = "`MemoryCitationEntry`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct MemoryCitationEntry {
    #[serde(rename = "lineEnd")]
    pub line_end: u32,
    #[serde(rename = "lineStart")]
    pub line_start: u32,
    pub note: ::std::string::String,
    pub path: ::std::string::String,
}
#[doc = "`MessageFileEnvironment`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct MessageFileEnvironment {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub cwd: ::std::option::Option<LegacyAppPathString>,
    #[serde(rename = "environmentId")]
    pub environment_id: ::std::string::String,
    #[serde(rename = "workspaceRoots")]
    pub workspace_roots: ::std::vec::Vec<LegacyAppPathString>,
}
#[doc = "`MessagePhase`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum MessagePhase {
    #[serde(rename = "commentary")]
    Commentary,
    #[serde(rename = "partial_answer")]
    PartialAnswer,
    #[serde(rename = "final_answer")]
    FinalAnswer,
}
impl ::std::convert::TryFrom<&str> for MessagePhase {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MessagePhase {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for MessagePhase {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Commentary => f.write_str("commentary"),
            Self::PartialAnswer => f.write_str("partial_answer"),
            Self::FinalAnswer => f.write_str("final_answer"),
        }
    }
}
impl ::std::str::FromStr for MessagePhase {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "commentary" => Ok(Self::Commentary),
            "partial_answer" => Ok(Self::PartialAnswer),
            "final_answer" => Ok(Self::FinalAnswer),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`MisalignmentErrorDetails`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct MisalignmentErrorDetails {
    #[serde(
        rename = "detailedExplanation",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub detailed_explanation: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "errorType",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub error_type: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "reviewTarget",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub review_target: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub steer: ::std::option::Option<MisalignmentSteer>,
}
#[doc = "`MisalignmentSteer`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct MisalignmentSteer {
    pub message: ::std::string::String,
}
#[doc = "`ModeKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ModeKind {
    #[serde(rename = "plan")]
    Plan,
    #[serde(rename = "default")]
    Default,
}
impl ::std::convert::TryFrom<&str> for ModeKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ModeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ModeKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Plan => f.write_str("plan"),
            Self::Default => f.write_str("default"),
        }
    }
}
impl ::std::str::FromStr for ModeKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "plan" => Ok(Self::Plan),
            "default" => Ok(Self::Default),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`NetworkAccess`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum NetworkAccess {
    #[serde(rename = "restricted")]
    Restricted,
    #[serde(rename = "enabled")]
    Enabled,
}
impl ::std::convert::TryFrom<&str> for NetworkAccess {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for NetworkAccess {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for NetworkAccess {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Restricted => f.write_str("restricted"),
            Self::Enabled => f.write_str("enabled"),
        }
    }
}
impl ::std::str::FromStr for NetworkAccess {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "restricted" => Ok(Self::Restricted),
            "enabled" => Ok(Self::Enabled),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`NetworkApprovalContext`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct NetworkApprovalContext {
    pub host: ::std::string::String,
    pub protocol: NetworkApprovalProtocol,
}
#[doc = "`NetworkApprovalProtocol`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum NetworkApprovalProtocol {
    #[serde(rename = "http")]
    Http,
    #[serde(rename = "https")]
    Https,
    #[serde(rename = "socks5Tcp")]
    Socks5Tcp,
    #[serde(rename = "socks5Udp")]
    Socks5Udp,
}
impl ::std::convert::TryFrom<&str> for NetworkApprovalProtocol {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for NetworkApprovalProtocol {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for NetworkApprovalProtocol {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Http => f.write_str("http"),
            Self::Https => f.write_str("https"),
            Self::Socks5Tcp => f.write_str("socks5Tcp"),
            Self::Socks5Udp => f.write_str("socks5Udp"),
        }
    }
}
impl ::std::str::FromStr for NetworkApprovalProtocol {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "http" => Ok(Self::Http),
            "https" => Ok(Self::Https),
            "socks5Tcp" => Ok(Self::Socks5Tcp),
            "socks5Udp" => Ok(Self::Socks5Udp),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`NetworkPolicyAmendment`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct NetworkPolicyAmendment {
    pub action: NetworkPolicyRuleAction,
    pub host: ::std::string::String,
}
#[doc = "`NetworkPolicyRuleAction`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum NetworkPolicyRuleAction {
    #[serde(rename = "allow")]
    Allow,
    #[serde(rename = "deny")]
    Deny,
}
impl ::std::convert::TryFrom<&str> for NetworkPolicyRuleAction {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for NetworkPolicyRuleAction {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for NetworkPolicyRuleAction {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Allow => f.write_str("allow"),
            Self::Deny => f.write_str("deny"),
        }
    }
}
impl ::std::str::FromStr for NetworkPolicyRuleAction {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "allow" => Ok(Self::Allow),
            "deny" => Ok(Self::Deny),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`NonSteerableTurnKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum NonSteerableTurnKind {
    #[serde(rename = "review")]
    Review,
    #[serde(rename = "compact")]
    Compact,
}
impl ::std::convert::TryFrom<&str> for NonSteerableTurnKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for NonSteerableTurnKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for NonSteerableTurnKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Review => f.write_str("review"),
            Self::Compact => f.write_str("compact"),
        }
    }
}
impl ::std::str::FromStr for NonSteerableTurnKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "review" => Ok(Self::Review),
            "compact" => Ok(Self::Compact),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`PatchApplyStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum PatchApplyStatus {
    #[serde(rename = "inProgress")]
    InProgress,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "declined")]
    Declined,
}
impl ::std::convert::TryFrom<&str> for PatchApplyStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PatchApplyStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PatchApplyStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InProgress => f.write_str("inProgress"),
            Self::Completed => f.write_str("completed"),
            Self::Failed => f.write_str("failed"),
            Self::Declined => f.write_str("declined"),
        }
    }
}
impl ::std::str::FromStr for PatchApplyStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "inProgress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "declined" => Ok(Self::Declined),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`PatchChangeKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum PatchChangeKind {
    #[doc = "AddPatchChangeKind"]
    #[serde(rename = "add")]
    Add,
    #[doc = "DeletePatchChangeKind"]
    #[serde(rename = "delete")]
    Delete,
    #[doc = "UpdatePatchChangeKind"]
    #[serde(rename = "update")]
    Update {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        move_path: ::std::option::Option<::std::string::String>,
    },
}
#[doc = "`Personality`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum Personality {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "friendly")]
    Friendly,
    #[serde(rename = "pragmatic")]
    Pragmatic,
}
impl ::std::convert::TryFrom<&str> for Personality {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Personality {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Personality {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::None => f.write_str("none"),
            Self::Friendly => f.write_str("friendly"),
            Self::Pragmatic => f.write_str("pragmatic"),
        }
    }
}
impl ::std::str::FromStr for Personality {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "none" => Ok(Self::None),
            "friendly" => Ok(Self::Friendly),
            "pragmatic" => Ok(Self::Pragmatic),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`PlanType`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum PlanType {
    #[serde(rename = "free")]
    Free,
    #[serde(rename = "go")]
    Go,
    #[serde(rename = "plus")]
    Plus,
    #[serde(rename = "pro")]
    Pro,
    #[serde(rename = "prolite")]
    Prolite,
    #[serde(rename = "promax")]
    Promax,
    #[serde(rename = "team")]
    Team,
    #[serde(rename = "self_serve_business_prolite")]
    SelfServeBusinessProlite,
    #[serde(rename = "self_serve_business_usage_based")]
    SelfServeBusinessUsageBased,
    #[serde(rename = "business")]
    Business,
    #[serde(rename = "ent26")]
    Ent26,
    #[serde(rename = "hc_consumption")]
    HcConsumption,
    #[serde(rename = "law")]
    Law,
    #[serde(rename = "finserv")]
    Finserv,
    #[serde(rename = "enterprise_cbp_automation")]
    EnterpriseCbpAutomation,
    #[serde(rename = "enterprise_cbp_usage_based")]
    EnterpriseCbpUsageBased,
    #[serde(rename = "enterprise")]
    Enterprise,
    #[serde(rename = "edu")]
    Edu,
    #[serde(rename = "edu_plus")]
    EduPlus,
    #[serde(rename = "edu_pro")]
    EduPro,
    #[serde(rename = "sci")]
    Sci,
    #[serde(rename = "sci_plus")]
    SciPlus,
    #[serde(rename = "unknown")]
    Unknown,
}
impl ::std::convert::TryFrom<&str> for PlanType {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PlanType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PlanType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Free => f.write_str("free"),
            Self::Go => f.write_str("go"),
            Self::Plus => f.write_str("plus"),
            Self::Pro => f.write_str("pro"),
            Self::Prolite => f.write_str("prolite"),
            Self::Promax => f.write_str("promax"),
            Self::Team => f.write_str("team"),
            Self::SelfServeBusinessProlite => f.write_str("self_serve_business_prolite"),
            Self::SelfServeBusinessUsageBased => f.write_str("self_serve_business_usage_based"),
            Self::Business => f.write_str("business"),
            Self::Ent26 => f.write_str("ent26"),
            Self::HcConsumption => f.write_str("hc_consumption"),
            Self::Law => f.write_str("law"),
            Self::Finserv => f.write_str("finserv"),
            Self::EnterpriseCbpAutomation => f.write_str("enterprise_cbp_automation"),
            Self::EnterpriseCbpUsageBased => f.write_str("enterprise_cbp_usage_based"),
            Self::Enterprise => f.write_str("enterprise"),
            Self::Edu => f.write_str("edu"),
            Self::EduPlus => f.write_str("edu_plus"),
            Self::EduPro => f.write_str("edu_pro"),
            Self::Sci => f.write_str("sci"),
            Self::SciPlus => f.write_str("sci_plus"),
            Self::Unknown => f.write_str("unknown"),
        }
    }
}
impl ::std::str::FromStr for PlanType {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "free" => Ok(Self::Free),
            "go" => Ok(Self::Go),
            "plus" => Ok(Self::Plus),
            "pro" => Ok(Self::Pro),
            "prolite" => Ok(Self::Prolite),
            "promax" => Ok(Self::Promax),
            "team" => Ok(Self::Team),
            "self_serve_business_prolite" => Ok(Self::SelfServeBusinessProlite),
            "self_serve_business_usage_based" => Ok(Self::SelfServeBusinessUsageBased),
            "business" => Ok(Self::Business),
            "ent26" => Ok(Self::Ent26),
            "hc_consumption" => Ok(Self::HcConsumption),
            "law" => Ok(Self::Law),
            "finserv" => Ok(Self::Finserv),
            "enterprise_cbp_automation" => Ok(Self::EnterpriseCbpAutomation),
            "enterprise_cbp_usage_based" => Ok(Self::EnterpriseCbpUsageBased),
            "enterprise" => Ok(Self::Enterprise),
            "edu" => Ok(Self::Edu),
            "edu_plus" => Ok(Self::EduPlus),
            "edu_pro" => Ok(Self::EduPro),
            "sci" => Ok(Self::Sci),
            "sci_plus" => Ok(Self::SciPlus),
            "unknown" => Ok(Self::Unknown),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`PromptWellbeingResult`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct PromptWellbeingResult {
    #[serde(rename = "inputItemId")]
    pub input_item_id: ::std::string::String,
    pub labels: ::std::vec::Vec<::std::string::String>,
    pub scores: ::std::collections::HashMap<::std::string::String, f64>,
}
#[doc = "`ReasoningEffort`"]
#[derive(:: serde :: Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ReasoningEffort(::std::string::String);
impl ::std::ops::Deref for ReasoningEffort {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ReasoningEffort> for ::std::string::String {
    fn from(value: ReasoningEffort) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for ReasoningEffort {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReasoningEffort {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for ReasoningEffort {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ReasoningEffort {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for ReasoningEffort {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(::std::string::String::deserialize(deserializer)?)
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
#[doc = "`ReasoningSummary`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ReasoningSummary {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "concise")]
    Concise,
    #[serde(rename = "detailed")]
    Detailed,
    #[serde(rename = "none")]
    None,
}
impl ::std::convert::TryFrom<&str> for ReasoningSummary {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReasoningSummary {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ReasoningSummary {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Auto => f.write_str("auto"),
            Self::Concise => f.write_str("concise"),
            Self::Detailed => f.write_str("detailed"),
            Self::None => f.write_str("none"),
        }
    }
}
impl ::std::str::FromStr for ReasoningSummary {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "auto" => Ok(Self::Auto),
            "concise" => Ok(Self::Concise),
            "detailed" => Ok(Self::Detailed),
            "none" => Ok(Self::None),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ResponseStreamConnectionFailedCodexErrorInfoResponseStreamConnectionFailed`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ResponseStreamConnectionFailedCodexErrorInfoResponseStreamConnectionFailed {
    #[serde(
        rename = "httpStatusCode",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub http_status_code: ::std::option::Option<u16>,
}
#[doc = "`ResponseStreamDisconnectedCodexErrorInfoResponseStreamDisconnected`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ResponseStreamDisconnectedCodexErrorInfoResponseStreamDisconnected {
    #[serde(
        rename = "httpStatusCode",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub http_status_code: ::std::option::Option<u16>,
}
#[doc = "`ResponseTooManyFailedAttemptsCodexErrorInfoResponseTooManyFailedAttempts`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ResponseTooManyFailedAttemptsCodexErrorInfoResponseTooManyFailedAttempts {
    #[serde(
        rename = "httpStatusCode",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub http_status_code: ::std::option::Option<u16>,
}
#[doc = "`SandboxMode`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum SandboxMode {
    #[serde(rename = "read-only")]
    ReadOnly,
    #[serde(rename = "workspace-write")]
    WorkspaceWrite,
    #[serde(rename = "danger-full-access")]
    DangerFullAccess,
}
impl ::std::convert::TryFrom<&str> for SandboxMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SandboxMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for SandboxMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ReadOnly => f.write_str("read-only"),
            Self::WorkspaceWrite => f.write_str("workspace-write"),
            Self::DangerFullAccess => f.write_str("danger-full-access"),
        }
    }
}
impl ::std::str::FromStr for SandboxMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "read-only" => Ok(Self::ReadOnly),
            "workspace-write" => Ok(Self::WorkspaceWrite),
            "danger-full-access" => Ok(Self::DangerFullAccess),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`SandboxPolicy`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum SandboxPolicy {
    #[doc = "DangerFullAccessSandboxPolicy"]
    #[serde(rename = "dangerFullAccess")]
    DangerFullAccess,
    #[doc = "ReadOnlySandboxPolicy"]
    #[serde(rename = "readOnly")]
    ReadOnly {
        #[serde(rename = "networkAccess", default)]
        network_access: bool,
    },
    #[doc = "ExternalSandboxSandboxPolicy"]
    #[serde(rename = "externalSandbox")]
    ExternalSandbox {
        #[serde(
            rename = "networkAccess",
            default = "defaults::sandbox_policy_external_sandbox_network_access"
        )]
        network_access: NetworkAccess,
    },
    #[doc = "WorkspaceWriteSandboxPolicy"]
    #[serde(rename = "workspaceWrite")]
    WorkspaceWrite {
        #[serde(rename = "excludeSlashTmp", default)]
        exclude_slash_tmp: bool,
        #[serde(rename = "excludeTmpdirEnvVar", default)]
        exclude_tmpdir_env_var: bool,
        #[serde(rename = "networkAccess", default)]
        network_access: bool,
        #[serde(
            rename = "writableRoots",
            default,
            skip_serializing_if = "::std::vec::Vec::is_empty"
        )]
        writable_roots: ::std::vec::Vec<AbsolutePathBuf>,
    },
}
#[doc = "`SessionSource`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum SessionSource {
    #[serde(rename = "cli")]
    Cli,
    #[serde(rename = "vscode")]
    Vscode,
    #[serde(rename = "exec")]
    Exec,
    #[serde(rename = "appServer")]
    AppServer,
    #[serde(rename = "unknown")]
    Unknown,
    #[serde(rename = "custom")]
    Custom(::std::string::String),
    #[serde(rename = "subAgent")]
    SubAgent(SubAgentSource),
}
impl ::std::convert::From<SubAgentSource> for SessionSource {
    fn from(value: SubAgentSource) -> Self {
        Self::SubAgent(value)
    }
}
#[doc = "`Settings`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct Settings {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub developer_instructions: ::std::option::Option<::std::string::String>,
    pub model: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub reasoning_effort: ::std::option::Option<ReasoningEffort>,
}
#[doc = "`SubAgentActivityKind`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum SubAgentActivityKind {
    #[serde(rename = "started")]
    Started,
    #[serde(rename = "interacted")]
    Interacted,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "completed")]
    Completed,
}
impl ::std::convert::TryFrom<&str> for SubAgentActivityKind {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SubAgentActivityKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for SubAgentActivityKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Started => f.write_str("started"),
            Self::Interacted => f.write_str("interacted"),
            Self::Interrupted => f.write_str("interrupted"),
            Self::Completed => f.write_str("completed"),
        }
    }
}
impl ::std::str::FromStr for SubAgentActivityKind {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "started" => Ok(Self::Started),
            "interacted" => Ok(Self::Interacted),
            "interrupted" => Ok(Self::Interrupted),
            "completed" => Ok(Self::Completed),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`SubAgentSource`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum SubAgentSource {
    #[serde(rename = "review")]
    Review,
    #[serde(rename = "compact")]
    Compact,
    #[serde(rename = "memory_consolidation")]
    MemoryConsolidation,
    #[serde(rename = "thread_spawn")]
    ThreadSpawn {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        agent_nickname: ::std::option::Option<::std::string::String>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        agent_path: ::std::option::Option<AgentPath>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        agent_role: ::std::option::Option<::std::string::String>,
        depth: i32,
        parent_thread_id: ThreadId,
    },
    #[serde(rename = "other")]
    Other(::std::string::String),
}
#[doc = "`TextElement`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct TextElement {
    #[serde(rename = "byteRange")]
    pub byte_range: ByteRange,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub placeholder: ::std::option::Option<::std::string::String>,
}
#[doc = "`Thread`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct Thread {
    #[serde(
        rename = "agentNickname",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub agent_nickname: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "agentRole",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub agent_role: ::std::option::Option<::std::string::String>,
    #[serde(rename = "cliVersion")]
    pub cli_version: ::std::string::String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    pub cwd: AbsolutePathBuf,
    pub ephemeral: bool,
    #[serde(
        rename = "forkedFromId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub forked_from_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "gitInfo",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub git_info: ::std::option::Option<GitInfo>,
    #[serde(rename = "historyMode", default = "defaults::thread_history_mode")]
    pub history_mode: ThreadHistoryMode,
    pub id: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub model: ::std::option::Option<::std::string::String>,
    #[serde(rename = "modelProvider")]
    pub model_provider: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub name: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub originator: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "parentThreadId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub parent_thread_id: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub path: ::std::option::Option<::std::string::String>,
    pub preview: ::std::string::String,
    #[serde(
        rename = "projectId",
        deserialize_with = "::std::option::Option::deserialize"
    )]
    pub project_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "reasoningEffort",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub reasoning_effort: ::std::option::Option<ReasoningEffort>,
    #[serde(
        rename = "recencyAt",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub recency_at: ::std::option::Option<i64>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub section: ::std::option::Option<ThreadSection>,
    #[serde(
        rename = "sectionEnteredAt",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub section_entered_at: ::std::option::Option<i64>,
    #[serde(rename = "sessionId")]
    pub session_id: ::std::string::String,
    pub source: SessionSource,
    pub status: ThreadStatus,
    #[serde(
        rename = "threadSource",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub thread_source: ::std::option::Option<ThreadSource>,
    pub turns: ::std::vec::Vec<Turn>,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}
#[doc = "`ThreadActiveFlag`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ThreadActiveFlag {
    #[serde(rename = "waitingOnApproval")]
    WaitingOnApproval,
    #[serde(rename = "waitingOnUserInput")]
    WaitingOnUserInput,
}
impl ::std::convert::TryFrom<&str> for ThreadActiveFlag {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ThreadActiveFlag {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ThreadActiveFlag {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::WaitingOnApproval => f.write_str("waitingOnApproval"),
            Self::WaitingOnUserInput => f.write_str("waitingOnUserInput"),
        }
    }
}
impl ::std::str::FromStr for ThreadActiveFlag {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "waitingOnApproval" => Ok(Self::WaitingOnApproval),
            "waitingOnUserInput" => Ok(Self::WaitingOnUserInput),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ThreadHistoryMode`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ThreadHistoryMode {
    #[serde(rename = "legacy")]
    Legacy,
    #[serde(rename = "paginated")]
    Paginated,
}
impl ::std::convert::TryFrom<&str> for ThreadHistoryMode {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ThreadHistoryMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ThreadHistoryMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Legacy => f.write_str("legacy"),
            Self::Paginated => f.write_str("paginated"),
        }
    }
}
impl ::std::str::FromStr for ThreadHistoryMode {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "legacy" => Ok(Self::Legacy),
            "paginated" => Ok(Self::Paginated),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ThreadId`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(transparent)]
pub struct ThreadId(pub ::std::string::String);
impl ::std::ops::Deref for ThreadId {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ThreadId> for ::std::string::String {
    fn from(value: ThreadId) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::string::String> for ThreadId {
    fn from(value: ::std::string::String) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for ThreadId {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ThreadId {
    type Err = ::std::convert::Infallible;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.to_string()))
    }
}
#[doc = "`ThreadItem`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type")]
pub enum ThreadItem {
    #[doc = "UserMessageThreadItem"]
    #[serde(rename = "userMessage")]
    UserMessage {
        #[serde(
            rename = "clientId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        client_id: ::std::option::Option<::std::string::String>,
        content: ::std::vec::Vec<UserInput>,
        id: ::std::string::String,
    },
    #[doc = "HookPromptThreadItem"]
    #[serde(rename = "hookPrompt")]
    HookPrompt {
        fragments: ::std::vec::Vec<HookPromptFragment>,
        id: ::std::string::String,
    },
    #[doc = "AgentMessageThreadItem"]
    #[serde(rename = "agentMessage")]
    AgentMessage {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        delivery: ::std::option::Option<AgentMessageDelivery>,
        #[serde(
            rename = "fileEnvironment",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        file_environment: ::std::option::Option<MessageFileEnvironment>,
        id: ::std::string::String,
        #[serde(
            rename = "memoryCitation",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        memory_citation: ::std::option::Option<MemoryCitation>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        moderation: ::std::option::Option<AgentMessageModeration>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        phase: ::std::option::Option<MessagePhase>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        questions: ::std::option::Option<::std::vec::Vec<AsyncUserInputQuestion>>,
        text: ::std::string::String,
    },
    #[doc = "FunctionCallOutputThreadItem"]
    #[serde(rename = "functionCallOutput")]
    FunctionCallOutput {
        id: ::std::string::String,
        #[serde(
            rename = "isSteer",
            default,
            deserialize_with = "::json_serde::deserialize_some",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        is_steer: ::std::option::Option<bool>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        kind: ::std::option::Option<FunctionCallOutputKind>,
        name: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        namespace: ::std::option::Option<::std::string::String>,
        output: FunctionCallOutputBody,
    },
    #[doc = "PlanThreadItem"]
    #[serde(rename = "plan")]
    Plan {
        id: ::std::string::String,
        text: ::std::string::String,
    },
    #[doc = "ReasoningThreadItem"]
    #[serde(rename = "reasoning")]
    Reasoning {
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        content: ::std::vec::Vec<::std::string::String>,
        id: ::std::string::String,
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        summary: ::std::vec::Vec<::std::string::String>,
    },
    #[doc = "CommandExecutionThreadItem"]
    #[serde(rename = "commandExecution")]
    CommandExecution {
        #[serde(
            rename = "aggregatedOutput",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        aggregated_output: ::std::option::Option<::std::string::String>,
        command: ::std::string::String,
        #[serde(rename = "commandActions")]
        command_actions: ::std::vec::Vec<CommandAction>,
        cwd: LegacyAppPathString,
        #[serde(
            rename = "durationMs",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        duration_ms: ::std::option::Option<i64>,
        #[serde(
            rename = "exitCode",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        exit_code: ::std::option::Option<i32>,
        id: ::std::string::String,
        #[serde(
            rename = "pluginId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        plugin_id: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "processId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        process_id: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "scriptPath",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        script_path: ::std::option::Option<::std::string::String>,
        #[serde(default = "defaults::thread_item_command_execution_source")]
        source: CommandExecutionSource,
        status: CommandExecutionStatus,
    },
    #[doc = "FileChangeThreadItem"]
    #[serde(rename = "fileChange")]
    FileChange {
        changes: ::std::vec::Vec<FileUpdateChange>,
        id: ::std::string::String,
        status: PatchApplyStatus,
    },
    #[doc = "McpToolCallThreadItem"]
    #[serde(rename = "mcpToolCall")]
    McpToolCall {
        #[serde(
            rename = "appContext",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        app_context: ::std::option::Option<McpToolCallAppContext>,
        arguments: ::serde_json::Value,
        #[serde(
            rename = "durationMs",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        duration_ms: ::std::option::Option<i64>,
        #[serde(
            rename = "environmentId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        environment_id: ::std::option::Option<::std::string::String>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        error: ::std::option::Option<McpToolCallError>,
        id: ::std::string::String,
        #[serde(
            rename = "mcpAppResourceUri",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        mcp_app_resource_uri: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "mcpAppUi",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        mcp_app_ui: ::std::option::Option<McpAppUi>,
        #[serde(
            rename = "pluginId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        plugin_id: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "readOnlyHint",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        read_only_hint: ::std::option::Option<bool>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        result: ::std::option::Option<McpToolCallResult>,
        server: ::std::string::String,
        status: McpToolCallStatus,
        tool: ::std::string::String,
    },
    #[doc = "DynamicToolCallThreadItem"]
    #[serde(rename = "dynamicToolCall")]
    DynamicToolCall {
        arguments: ::serde_json::Value,
        #[serde(
            rename = "contentItems",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        content_items: ::std::option::Option<::std::vec::Vec<DynamicToolCallOutputContentItem>>,
        #[serde(
            rename = "durationMs",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        duration_ms: ::std::option::Option<i64>,
        id: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        namespace: ::std::option::Option<::std::string::String>,
        status: DynamicToolCallStatus,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        success: ::std::option::Option<bool>,
        tool: ::std::string::String,
    },
    #[doc = "CollabAgentToolCallThreadItem"]
    #[serde(rename = "collabAgentToolCall")]
    CollabAgentToolCall {
        #[serde(rename = "agentsStates")]
        agents_states: ::std::collections::HashMap<::std::string::String, CollabAgentState>,
        id: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        model: ::std::option::Option<::std::string::String>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        prompt: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "reasoningEffort",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        reasoning_effort: ::std::option::Option<ReasoningEffort>,
        #[serde(rename = "receiverThreadIds")]
        receiver_thread_ids: ::std::vec::Vec<::std::string::String>,
        #[serde(rename = "senderThreadId")]
        sender_thread_id: ::std::string::String,
        status: CollabAgentToolCallStatus,
        tool: CollabAgentTool,
    },
    #[doc = "SubAgentActivityThreadItem"]
    #[serde(rename = "subAgentActivity")]
    SubAgentActivity {
        #[serde(rename = "agentPath")]
        agent_path: ::std::string::String,
        #[serde(rename = "agentThreadId")]
        agent_thread_id: ::std::string::String,
        id: ::std::string::String,
        kind: SubAgentActivityKind,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        model: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "reasoningEffort",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        reasoning_effort: ::std::option::Option<ReasoningEffort>,
    },
    #[doc = "WebSearchThreadItem"]
    #[serde(rename = "webSearch")]
    WebSearch {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        action: ::std::option::Option<WebSearchAction>,
        id: ::std::string::String,
        query: ::std::string::String,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        results: ::std::option::Option<::std::vec::Vec<::serde_json::Value>>,
    },
    #[doc = "ImageViewThreadItem"]
    #[serde(rename = "imageView")]
    ImageView {
        id: ::std::string::String,
        path: LegacyAppPathString,
    },
    #[doc = "SleepThreadItem"]
    #[serde(rename = "sleep")]
    Sleep {
        #[serde(rename = "durationMs")]
        duration_ms: u64,
        id: ::std::string::String,
    },
    #[doc = "ImageGenerationThreadItem"]
    #[serde(rename = "imageGeneration")]
    ImageGeneration {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        failure: ::std::option::Option<ImageGenerationFailure>,
        #[serde(
            rename = "generationId",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        generation_id: ::std::option::Option<::std::string::String>,
        id: ::std::string::String,
        #[serde(
            rename = "imageMetadata",
            default,
            skip_serializing_if = "::serde_json::Map::is_empty"
        )]
        image_metadata: ::serde_json::Map<::std::string::String, ::serde_json::Value>,
        #[serde(
            rename = "inputImages",
            default,
            skip_serializing_if = "::std::vec::Vec::is_empty"
        )]
        input_images: ::std::vec::Vec<ImageGenerationInputImage>,
        #[serde(
            rename = "revisedPrompt",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        revised_prompt: ::std::option::Option<::std::string::String>,
        #[serde(
            rename = "savedPath",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        saved_path: ::std::option::Option<AbsolutePathBuf>,
        status: ::std::string::String,
        #[serde(
            rename = "transparentBackground",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        transparent_background: ::std::option::Option<bool>,
    },
    #[doc = "EnteredReviewModeThreadItem"]
    #[serde(rename = "enteredReviewMode")]
    EnteredReviewMode {
        id: ::std::string::String,
        review: ::std::string::String,
    },
    #[doc = "ExitedReviewModeThreadItem"]
    #[serde(rename = "exitedReviewMode")]
    ExitedReviewMode {
        id: ::std::string::String,
        review: ::std::string::String,
    },
    #[doc = "ContextCompactionThreadItem"]
    #[serde(rename = "contextCompaction")]
    ContextCompaction { id: ::std::string::String },
}
#[doc = "`ThreadResumeParams`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
pub struct ThreadResumeParams {
    #[serde(
        rename = "approvalPolicy",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approval_policy: ::std::option::Option<AskForApproval>,
    #[serde(
        rename = "approvalsReviewer",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approvals_reviewer: ::std::option::Option<ApprovalsReviewer>,
    #[serde(
        rename = "baseInstructions",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub base_instructions: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub config:
        ::std::option::Option<::serde_json::Map<::std::string::String, ::serde_json::Value>>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub cwd: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "developerInstructions",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub developer_instructions: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "excludeTurns",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub exclude_turns: ::std::option::Option<bool>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub model: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "modelProvider",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub model_provider: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub personality: ::std::option::Option<Personality>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub sandbox: ::std::option::Option<SandboxMode>,
    #[serde(
        rename = "serviceTier",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier: ::std::option::Option<::std::string::String>,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
}
#[doc = "`ThreadResumeResponse`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct ThreadResumeResponse {
    #[serde(rename = "approvalPolicy")]
    pub approval_policy: AskForApproval,
    #[serde(rename = "approvalsReviewer")]
    pub approvals_reviewer: ApprovalsReviewer,
    #[serde(
        rename = "collaborationMode",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub collaboration_mode: ::std::option::Option<CollaborationMode>,
    pub cwd: AbsolutePathBuf,
    #[serde(
        rename = "disabledPluginIds",
        default,
        skip_serializing_if = "::std::vec::Vec::is_empty"
    )]
    pub disabled_plugin_ids: ::std::vec::Vec<::std::string::String>,
    #[serde(
        rename = "instructionSources",
        default,
        skip_serializing_if = "::std::vec::Vec::is_empty"
    )]
    pub instruction_sources: ::std::vec::Vec<LegacyAppPathString>,
    #[serde(
        rename = "itemsBackwardsCursor",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub items_backwards_cursor: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "itemsRevision",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub items_revision: ::std::option::Option<::std::string::String>,
    pub model: ::std::string::String,
    #[serde(rename = "modelProvider")]
    pub model_provider: ::std::string::String,
    #[serde(
        rename = "reasoningEffort",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub reasoning_effort: ::std::option::Option<ReasoningEffort>,
    pub sandbox: SandboxPolicy,
    #[serde(
        rename = "serviceTier",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier: ::std::option::Option<::std::string::String>,
    pub thread: Thread,
    #[serde(
        rename = "turnsBackwardsCursor",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub turns_backwards_cursor: ::std::option::Option<::std::string::String>,
}
#[doc = "`ThreadSection`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ThreadSection {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub appearance: ::std::option::Option<ThreadSectionAppearance>,
    pub id: ::std::string::String,
    pub name: ::std::string::String,
}
#[doc = "`ThreadSectionAppearance`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct ThreadSectionAppearance {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub color: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub icon: ::std::option::Option<::std::string::String>,
}
#[doc = "`ThreadSource`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(transparent)]
pub struct ThreadSource(pub ::std::string::String);
impl ::std::ops::Deref for ThreadSource {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ThreadSource> for ::std::string::String {
    fn from(value: ThreadSource) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::string::String> for ThreadSource {
    fn from(value: ::std::string::String) -> Self {
        Self(value)
    }
}
impl ::std::fmt::Display for ThreadSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ThreadSource {
    type Err = ::std::convert::Infallible;
    fn from_str(value: &str) -> ::std::result::Result<Self, Self::Err> {
        Ok(Self(value.to_string()))
    }
}
#[doc = "`ThreadStartParams`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Default, Eq, PartialEq)]
pub struct ThreadStartParams {
    #[serde(
        rename = "approvalPolicy",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approval_policy: ::std::option::Option<AskForApproval>,
    #[serde(
        rename = "approvalsReviewer",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approvals_reviewer: ::std::option::Option<ApprovalsReviewer>,
    #[serde(
        rename = "baseInstructions",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub base_instructions: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub config:
        ::std::option::Option<::serde_json::Map<::std::string::String, ::serde_json::Value>>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub cwd: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "developerInstructions",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub developer_instructions: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub ephemeral: ::std::option::Option<bool>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub model: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "modelProvider",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub model_provider: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub personality: ::std::option::Option<Personality>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub sandbox: ::std::option::Option<SandboxMode>,
    #[serde(
        rename = "serviceName",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_name: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "serviceTier",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "sessionStartSource",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub session_start_source: ::std::option::Option<ThreadStartSource>,
    #[serde(
        rename = "threadSource",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub thread_source: ::std::option::Option<ThreadSource>,
}
#[doc = "`ThreadStartResponse`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct ThreadStartResponse {
    #[serde(rename = "approvalPolicy")]
    pub approval_policy: AskForApproval,
    #[serde(rename = "approvalsReviewer")]
    pub approvals_reviewer: ApprovalsReviewer,
    pub cwd: AbsolutePathBuf,
    #[serde(
        rename = "disabledPluginIds",
        default,
        skip_serializing_if = "::std::vec::Vec::is_empty"
    )]
    pub disabled_plugin_ids: ::std::vec::Vec<::std::string::String>,
    #[serde(
        rename = "instructionSources",
        default,
        skip_serializing_if = "::std::vec::Vec::is_empty"
    )]
    pub instruction_sources: ::std::vec::Vec<LegacyAppPathString>,
    pub model: ::std::string::String,
    #[serde(rename = "modelProvider")]
    pub model_provider: ::std::string::String,
    #[serde(
        rename = "reasoningEffort",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub reasoning_effort: ::std::option::Option<ReasoningEffort>,
    pub sandbox: SandboxPolicy,
    #[serde(
        rename = "serviceTier",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier: ::std::option::Option<::std::string::String>,
    pub thread: Thread,
}
#[doc = "`ThreadStartSource`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum ThreadStartSource {
    #[serde(rename = "startup")]
    Startup,
    #[serde(rename = "clear")]
    Clear,
}
impl ::std::convert::TryFrom<&str> for ThreadStartSource {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ThreadStartSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ThreadStartSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Startup => f.write_str("startup"),
            Self::Clear => f.write_str("clear"),
        }
    }
}
impl ::std::str::FromStr for ThreadStartSource {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "startup" => Ok(Self::Startup),
            "clear" => Ok(Self::Clear),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`ThreadStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type", content = "activeFlags")]
pub enum ThreadStatus {
    #[doc = "NotLoadedThreadStatus"]
    #[serde(rename = "notLoaded")]
    NotLoaded,
    #[doc = "IdleThreadStatus"]
    #[serde(rename = "idle")]
    Idle,
    #[doc = "SystemErrorThreadStatus"]
    #[serde(rename = "systemError")]
    SystemError,
    #[doc = "ActiveThreadStatus"]
    #[serde(rename = "active")]
    Active(::std::vec::Vec<ThreadActiveFlag>),
}
impl ::std::convert::From<::std::vec::Vec<ThreadActiveFlag>> for ThreadStatus {
    fn from(value: ::std::vec::Vec<ThreadActiveFlag>) -> Self {
        Self::Active(value)
    }
}
#[doc = "`TrustedContacts`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum TrustedContacts {
    #[serde(rename = "check")]
    Check,
    #[serde(rename = "skip")]
    Skip,
}
impl ::std::convert::TryFrom<&str> for TrustedContacts {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TrustedContacts {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for TrustedContacts {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Check => f.write_str("check"),
            Self::Skip => f.write_str("skip"),
        }
    }
}
impl ::std::str::FromStr for TrustedContacts {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "check" => Ok(Self::Check),
            "skip" => Ok(Self::Skip),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`Turn`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct Turn {
    #[serde(
        rename = "clientTurnId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub client_turn_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "completedAt",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub completed_at: ::std::option::Option<i64>,
    #[serde(
        rename = "durationMs",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub duration_ms: ::std::option::Option<i64>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub error: ::std::option::Option<TurnError>,
    pub id: ::std::string::String,
    pub items: ::std::vec::Vec<ThreadItem>,
    #[serde(rename = "itemsView", default = "defaults::turn_items_view")]
    pub items_view: TurnItemsView,
    #[serde(
        rename = "rootTurnId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub root_turn_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "startedAt",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub started_at: ::std::option::Option<i64>,
    pub status: TurnStatus,
}
#[doc = "`TurnCompletedNotification`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct TurnCompletedNotification {
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    pub turn: Turn,
}
#[doc = "`TurnError`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, PartialEq)]
pub struct TurnError {
    #[serde(
        rename = "additionalDetails",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub additional_details: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "codexErrorInfo",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub codex_error_info: ::std::option::Option<CodexErrorInfo>,
    pub message: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub misalignment: ::std::option::Option<MisalignmentErrorDetails>,
}
#[doc = "`TurnInterruptParams`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct TurnInterruptParams {
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(rename = "turnId")]
    pub turn_id: ::std::string::String,
}
#[doc = "`TurnItemsView`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum TurnItemsView {
    #[serde(rename = "notLoaded")]
    NotLoaded,
    #[serde(rename = "summary")]
    Summary,
    #[serde(rename = "full")]
    Full,
}
impl ::std::convert::TryFrom<&str> for TurnItemsView {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TurnItemsView {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for TurnItemsView {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::NotLoaded => f.write_str("notLoaded"),
            Self::Summary => f.write_str("summary"),
            Self::Full => f.write_str("full"),
        }
    }
}
impl ::std::str::FromStr for TurnItemsView {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "notLoaded" => Ok(Self::NotLoaded),
            "summary" => Ok(Self::Summary),
            "full" => Ok(Self::Full),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`TurnStartParams`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, Eq, Hash, PartialEq)]
pub struct TurnStartParams {
    #[serde(
        rename = "approvalPolicy",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approval_policy: ::std::option::Option<AskForApproval>,
    #[serde(
        rename = "approvalsReviewer",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub approvals_reviewer: ::std::option::Option<ApprovalsReviewer>,
    #[serde(
        rename = "clientUserMessageId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub client_user_message_id: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub cwd: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "disabledPluginIds",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub disabled_plugin_ids: ::std::option::Option<::std::vec::Vec<::std::string::String>>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub effort: ::std::option::Option<ReasoningEffort>,
    pub input: ::std::vec::Vec<UserInput>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub model: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "outputSchema",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub output_schema: ::std::option::Option<::serde_json::Value>,
    #[serde(
        rename = "parentTurnId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub parent_turn_id: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub personality: ::std::option::Option<Personality>,
    #[serde(
        rename = "rootTurnId",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub root_turn_id: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "sandboxPolicy",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub sandbox_policy: ::std::option::Option<SandboxPolicy>,
    #[serde(
        rename = "serviceTier",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier: ::std::option::Option<::std::string::String>,
    #[serde(
        rename = "serviceTierForTurn",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub service_tier_for_turn: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub summary: ::std::option::Option<ReasoningSummary>,
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    #[serde(
        rename = "toolOutput",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub tool_output: ::std::option::Option<TurnToolOutput>,
    #[serde(
        rename = "turnTrigger",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub turn_trigger: ::std::option::Option<::std::string::String>,
}
#[doc = "`TurnStartResponse`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct TurnStartResponse {
    pub turn: Turn,
}
#[doc = "`TurnStartedNotification`"]
#[derive(:: serde :: Deserialize, :: serde :: Serialize, Clone, Debug, PartialEq)]
pub struct TurnStartedNotification {
    #[serde(rename = "threadId")]
    pub thread_id: ::std::string::String,
    pub turn: Turn,
}
#[doc = "`TurnStatus`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub enum TurnStatus {
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "inProgress")]
    InProgress,
}
impl ::std::convert::TryFrom<&str> for TurnStatus {
    type Error = self::error::ConversionError;
    fn try_from(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TurnStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for TurnStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Completed => f.write_str("completed"),
            Self::Interrupted => f.write_str("interrupted"),
            Self::Failed => f.write_str("failed"),
            Self::InProgress => f.write_str("inProgress"),
        }
    }
}
impl ::std::str::FromStr for TurnStatus {
    type Err = self::error::ConversionError;
    fn from_str(value: &str) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "completed" => Ok(Self::Completed),
            "interrupted" => Ok(Self::Interrupted),
            "failed" => Ok(Self::Failed),
            "inProgress" => Ok(Self::InProgress),
            _ => Err("invalid value".into()),
        }
    }
}
#[doc = "`TurnToolOutput`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
pub struct TurnToolOutput {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub kind: ::std::option::Option<FunctionCallOutputKind>,
    pub name: ::std::string::String,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub namespace: ::std::option::Option<::std::string::String>,
    pub output: FunctionCallOutputBody,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub retain: ::std::option::Option<bool>,
}
#[doc = "`UserInput`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum UserInput {
    #[doc = "TextUserInput"]
    #[serde(rename = "text")]
    Text {
        text: ::std::string::String,
        #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
        text_elements: ::std::vec::Vec<TextElement>,
    },
    #[doc = "ImageUserInput"]
    #[serde(rename = "image")]
    Image {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        detail: ::std::option::Option<ImageDetail>,
    },
    #[doc = "LocalImageUserInput"]
    #[serde(rename = "localImage")]
    LocalImage {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        detail: ::std::option::Option<ImageDetail>,
        path: ::std::string::String,
    },
    #[doc = "AudioUserInput"]
    #[serde(rename = "audio")]
    Audio,
    #[doc = "LocalAudioUserInput"]
    #[serde(rename = "localAudio")]
    LocalAudio { path: ::std::string::String },
    #[doc = "SkillUserInput"]
    #[serde(rename = "skill")]
    Skill {
        name: ::std::string::String,
        path: ::std::string::String,
    },
    #[doc = "MentionUserInput"]
    #[serde(rename = "mention")]
    Mention {
        name: ::std::string::String,
        path: ::std::string::String,
    },
}
#[doc = "`WebSearchAction`"]
#[derive(
    :: serde :: Deserialize,
    :: serde :: Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd,
)]
#[serde(tag = "type")]
pub enum WebSearchAction {
    #[doc = "SearchWebSearchAction"]
    #[serde(rename = "search")]
    Search {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        queries: ::std::option::Option<::std::vec::Vec<::std::string::String>>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        query: ::std::option::Option<::std::string::String>,
    },
    #[doc = "OpenPageWebSearchAction"]
    #[serde(rename = "openPage")]
    OpenPage {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        url: ::std::option::Option<::std::string::String>,
    },
    #[doc = "FindInPageWebSearchAction"]
    #[serde(rename = "findInPage")]
    FindInPage {
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        pattern: ::std::option::Option<::std::string::String>,
        #[serde(skip_serializing_if = "::std::option::Option::is_none")]
        url: ::std::option::Option<::std::string::String>,
    },
    #[doc = "OtherWebSearchAction"]
    #[serde(rename = "other")]
    Other,
}
#[doc = " Generation of default values for serde."]
pub mod defaults {
    pub(super) fn command_execution_request_approval_params_kind(
    ) -> super::CommandExecutionApprovalKind {
        super::CommandExecutionApprovalKind::Command
    }
    pub(super) fn sandbox_policy_external_sandbox_network_access() -> super::NetworkAccess {
        super::NetworkAccess::Restricted
    }
    pub(super) fn thread_history_mode() -> super::ThreadHistoryMode {
        super::ThreadHistoryMode::Legacy
    }
    pub(super) fn thread_item_command_execution_source() -> super::CommandExecutionSource {
        super::CommandExecutionSource::Agent
    }
    pub(super) fn turn_items_view() -> super::TurnItemsView {
        super::TurnItemsView::Full
    }
}
#[doc = " Error types."]
pub mod error {
    #[doc = r" Error from a `TryFrom` or `FromStr` implementation."]
    pub struct ConversionError(::std::borrow::Cow<'static, str>);
    impl ::std::error::Error for ConversionError {}
    impl ::std::fmt::Display for ConversionError {
        fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Display::fmt(&self.0, f)
        }
    }
    impl ::std::fmt::Debug for ConversionError {
        fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Debug::fmt(&self.0, f)
        }
    }
    impl From<&'static str> for ConversionError {
        fn from(value: &'static str) -> Self {
            Self(value.into())
        }
    }
    impl From<String> for ConversionError {
        fn from(value: String) -> Self {
            Self(value.into())
        }
    }
}
