// Global → Slack and Gmail: one block per service, in the order of the work: how it stands, the redirect address and the
// scopes to register, the client, what the agents may do, where, and the sign-in. Only an owner changes anything; other
// Admins read the state. The client secret is typed here and sent once: nothing on this page ever reads it back.

import { CopyButton, Stack } from "@earendil-works/elanor-react";
import type { Context, IdOf, KindName, Static, WorkspaceId } from "@earendil-works/p4/v1";
import type { AttemptId } from "@earendil-works/p4/v1/auth";
import { McpServerKind } from "@earendil-works/p4/v1/mcp";
import {
	ActionRow,
	type Access as Allowed,
	ConfirmSheet,
	ErrorLine,
	InputRow,
	KeyIcon,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMe,
	useMessages,
	useNames,
	useRolePlaces,
	useWatch,
	ValueRow,
} from "@earendil-works/p4/v1/web";
import { SignInForm } from "@earendil-works/p4/v1/web/auth";
import { useEffect, useMemo, useState } from "react";
import {
	type Access,
	BROWSER,
	type ConnectorsKind,
	FLOWS,
	SERVICES,
	type ServiceId,
	type ServiceState,
	scopesOf,
} from "./contract.ts";
import { messages, serviceName } from "./messages.ts";

/** The Settings thing as Manage gives it. */
type Manage = Allowed<typeof ConnectorsKind.contract, "manage">;

/** The redirect addresses as the server answers them. */
type Redirects = Awaited<ReturnType<Manage["redirectAddresses"]>>;

/** The choices, in the order they are offered; a service has those it has scopes for. */
const CHOICES = ["read", "drafts", "write"] as const satisfies readonly Static<typeof Access>[];

/** The Settings part: see the file's head. */
export function ConnectorsSettings({ held, readOnly, thing, workspace }: ThingSettingsProps<typeof ConnectorsKind>) {
	const { t } = useMessages(messages);
	const manage = held.can.manage;
	const services = useWatch(manage?.services);
	const me = useMe();
	const redirects = useRedirects(manage, me?.kind === "person" && me.owner);
	if (manage === undefined || services === undefined || me === undefined) return null;
	const owner = !readOnly && me.kind === "person" && me.owner;
	return (
		<Stack align="stretch" gap="medium">
			{SERVICES.map((service) => (
				<div data-connector={service} key={service}>
					<RowHeading>{serviceName(service)}</RowHeading>
					<State service={service} state={services[service]} />
					{owner ? (
						<Setup
							manage={manage}
							redirect={redirects?.[service]}
							service={service}
							state={services[service]}
							thing={thing}
							workspace={workspace}
						/>
					) : null}
				</div>
			))}
			{owner || readOnly ? null : <RowNote data={{ "data-connector-owner-only": "" }}>{t("ownerOnly")}</RowNote>}
		</Stack>
	);
}

/** What one service's rows get. */
type Props = {
	readonly service: ServiceId;
	readonly state: ServiceState;
	readonly manage: Manage;
};

/** The redirect addresses for this page's own address, asked once as an owner. */
function useRedirects(manage: Manage | undefined, owner: boolean): Redirects | undefined {
	const [redirects, setRedirects] = useState<Redirects>();
	const { run } = useAction(manage);
	useEffect(() => {
		if (manage === undefined || !owner) return;
		void run(async (ctx) => setRedirects(await manage.redirectAddresses({}, ctx)));
	}, [manage, owner, run]);
	return redirects;
}

/** How the service stands, and why a sign-in ended. */
function State({ service, state: { signIn, clientId, place } }: Omit<Props, "manage">) {
	const { t } = useMessages(messages);
	const name = serviceName(service);
	const said =
		signIn.kind === "signedIn"
			? signIn.who === ""
				? t("signedIn")
				: t("signedInAs", signIn.who)
			: t(signIn.kind === "notSetUp" ? "notSetUp" : "signedOut");
	const why = () => {
		if (signIn.kind === "signedIn") {
			if (signIn.partial) return t("partial", name);
			return place === null ? t("placeNeeded") : undefined;
		}
		if (signIn.kind === "notSetUp") return t("setUpHint", name);
		switch (signIn.ended?.why) {
			case undefined:
				return undefined;
			case "refused":
				return t("endedRefused", name, signIn.ended.code);
			case "access":
				return t("endedAccess");
			case "client":
				return t("endedClient");
			case "lost":
				return t("endedLost");
			case "excess":
				return t("endedExcess", name);
		}
	};
	const note = why();
	return (
		<>
			<RowList>
				<ValueRow
					data={{ "data-connector-state": signIn.kind }}
					description={clientId === "" ? undefined : `${t("clientId")}: ${clientId}`}
					label={t("state")}
					value={said}
				/>
			</RowList>
			{note === undefined ? null : <RowNote data={{ "data-connector-why": "" }}>{note}</RowNote>}
		</>
	);
}

/** An owner's rows: what to register, the client, the choice, the place, the sign-in. */
function Setup({
	redirect,
	thing,
	workspace,
	...props
}: Props & {
	/** The redirect address; `null`: none from this page's address; `undefined`: not known yet. */
	readonly redirect: string | null | undefined;
	readonly thing: IdOf<typeof ConnectorsKind>;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const { service, state } = props;
	const name = serviceName(service);
	const scopes = (scopesOf(service, state.access) ?? []).join(" ");
	return (
		<>
			<RowList>
				<ValueRow
					control={redirect ? <Copy label={`${t("copy")}: ${t("redirect")}`} value={redirect} /> : undefined}
					data={{ "data-connector-redirect": "" }}
					description={
						redirect === null
							? t("redirectNone", name)
							: redirect === undefined
								? undefined
								: `${t("redirectHint")} ${redirect}`
					}
					label={t("redirect")}
				/>
				<ValueRow
					control={<Copy label={`${t("copy")}: ${t("scopes")}`} value={scopes} />}
					data={{ "data-connector-scopes": "" }}
					description={t("scopesHint")}
					label={t("scopes")}
				/>
			</RowList>
			<ClientRows {...props} />
			<AccessRow {...props} />
			<PlaceRow {...props} workspace={workspace} />
			{state.signIn.kind === "notSetUp" ? null : <SignInRows {...props} thing={thing} />}
		</>
	);
}

/** Copies `value`. */
function Copy({ label, value }: { readonly label: string; readonly value: string }) {
	const { t } = useMessages(messages);
	return <CopyButton aria-label={label} copiedLabel={t("copied")} value={value} />;
}

/** The client: its two fields while there is none or it is replaced, else Replace and Remove. */
function ClientRows({ service, state, manage }: Props) {
	const { t } = useMessages(messages);
	const [replacing, setReplacing] = useState(false);
	const [removing, setRemoving] = useState(false);
	const [clientId, setClientId] = useState("");
	const [clientSecret, setClientSecret] = useState("");
	const save = useAction(manage);
	const has = state.clientId !== "";
	const close = () => {
		setClientId("");
		setClientSecret("");
		setReplacing(false);
	};
	const ready = clientId.trim() !== "" && clientSecret.trim() !== "" && !save.pending;
	const submit = async () => {
		if (!ready) return;
		const done = await save.run((ctx) => manage.setClient({ service, clientId, clientSecret }, ctx));
		if (done.kind === "done") close();
	};
	if (has && !replacing) {
		return (
			<>
				<RowList>
					<ActionRow
						data={{ "data-connector-replace": "" }}
						label={t("clientChange")}
						onChoose={() => setReplacing(true)}
						plain
					/>
					<ActionRow
						danger
						data={{ "data-connector-remove": "" }}
						label={t("clientRemove")}
						onChoose={() => setRemoving(true)}
					/>
				</RowList>
				{removing ? (
					<ConfirmSheet
						act={t("clientRemove")}
						onClose={() => setRemoving(false)}
						onConfirm={(ctx) => manage.removeClient({ service }, ctx)}
						text={t("clientRemoveText")}
						title={t("clientRemoveTitle", serviceName(service))}
					/>
				) : null}
			</>
		);
	}
	return (
		<>
			<RowList>
				<InputRow
					data={{ "data-connector-client-id": "" }}
					label={t("clientId")}
					onChange={setClientId}
					value={clientId}
				/>
				<InputRow
					data={{ "data-connector-client-secret": "" }}
					description={t("clientHint")}
					label={t("clientSecret")}
					onChange={setClientSecret}
					onSubmit={() => void submit()}
					secret
					value={clientSecret}
				/>
				<ActionRow
					data={{ "data-connector-save": "" }}
					disabled={!ready}
					label={t("clientSave")}
					onChoose={() => void submit()}
				/>
				{has ? <ActionRow label={t("clientCancel")} onChoose={close} plain /> : null}
			</RowList>
			<ErrorLine text={save.error} />
		</>
	);
}

/** What the agents may do; while signed in, another choice asks first, since it signs out. */
function AccessRow({ service, state, manage }: Props) {
	const { t } = useMessages(messages);
	const set = useAction(manage);
	const [asked, setAsked] = useState<Static<typeof Access>>();
	const labels = { read: t("accessRead"), drafts: t("accessDrafts"), write: t("accessWrite") };
	const hints = {
		read: t("accessReadHint", serviceName(service)),
		drafts: t("accessDraftsHint"),
		write: t("accessWriteHint"),
	};
	const options = CHOICES.filter((each) => scopesOf(service, each) !== undefined).map((value) => ({
		value,
		label: labels[value],
	}));
	const pick = (access: Static<typeof Access>) => {
		if (access === state.access) return;
		if (state.signIn.kind === "signedIn") return setAsked(access);
		void set.run((ctx) => manage.setAccess({ service, access }, ctx));
	};
	return (
		<>
			<RowList>
				<PickRow
					data={{ "data-connector-access": state.access }}
					description={hints[state.access]}
					label={t("access")}
					onPick={pick}
					options={options}
					value={state.access}
				/>
			</RowList>
			<ErrorLine text={set.error} />
			{asked === undefined ? null : (
				<ConfirmSheet
					act={t("accessChangeAct")}
					danger={false}
					onClose={() => setAsked(undefined)}
					onConfirm={(ctx) => manage.setAccess({ service, access: asked }, ctx)}
					text={
						<>
							{hints[asked]} {t("accessChangeText")}
						</>
					}
					title={t("accessChangeTitle")}
				/>
			)}
		</>
	);
}

/** Where the MCP server is made: Global or a place in it that holds others, where the owner may make one. */
function PlaceRow({ service, state, manage, workspace }: Props & { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const names = useNames();
	const set = useAction(manage);
	const places = useRolePlaces(workspace, MAKES_SERVERS);
	const rows = places.kind === "ready" ? places.rows : [];
	const options = rows.map(({ workspace: value, kind, name, path }) => ({
		value,
		// The path from Pi down to the place, itself last: shown without Pi, where every path starts.
		label:
			path.length > 1
				? path
						.slice(1)
						.map((each) => each.name)
						.join(" › ")
				: names.place(kind, name),
	}));
	return (
		<>
			<RowList>
				<PickRow<string>
					data={{ "data-connector-place": state.place ?? "" }}
					description={t("placeHint")}
					label={t("place")}
					onPick={(place) => {
						if (place !== state.place)
							void set.run((ctx) => manage.setPlace({ service, place: place as WorkspaceId }, ctx));
					}}
					options={options}
					placeholder={state.place === null || places.kind === "loading" ? t("placeNone") : t("placeHidden")}
					value={state.place ?? ""}
				/>
			</RowList>
			<ErrorLine text={set.error ?? (places.kind === "failed" ? places.error : undefined)} />
		</>
	);
}

/** The places an MCP server can be made in for others below: no session's. */
const MAKES_SERVERS: { readonly containers: true; readonly makes: { readonly name: KindName } } = {
	containers: true,
	makes: McpServerKind,
};

/** Sign in, or Sign in again with Sign out. */
function SignInRows({ service, state, manage, thing }: Props & { readonly thing: IdOf<typeof ConnectorsKind> }) {
	const { t } = useMessages(messages);
	const name = serviceName(service);
	const finish = useAction(manage);
	const [signingOut, setSigningOut] = useState(false);
	const [unconfirmed, setUnconfirmed] = useState(false);
	const signedIn = state.signIn.kind === "signedIn";
	const forThing = useMemo(
		() => ({ thing, start: (_method: string, context: Context) => manage.startSignIn({ service }, context) }),
		[manage, service, thing],
	);
	const done = (attempt: AttemptId) => {
		setUnconfirmed(false);
		void finish.run((ctx) => manage.signIn({ service, attempt }, ctx));
	};
	return (
		<div data-connector-sign-in={signedIn ? "again" : "ask"}>
			<SignInForm
				flow={FLOWS[service]}
				forThing={forThing}
				Icon={KeyIcon}
				label={t(signedIn ? "signInAgain" : "signIn")}
				methods={METHODS}
				name={name}
				onDone={done}
				press="row"
			/>
			<ErrorLine text={finish.error} />
			{signedIn ? (
				<RowList>
					<ActionRow
						danger
						data={{ "data-connector-sign-out": "" }}
						label={t("signOut")}
						onChoose={() => setSigningOut(true)}
					/>
				</RowList>
			) : null}
			{unconfirmed ? <RowNote data={{ "data-connector-not-revoked": "" }}>{t("notRevoked", name)}</RowNote> : null}
			{signingOut ? (
				<ConfirmSheet
					act={t("signOut")}
					onClose={() => setSigningOut(false)}
					onConfirm={async (ctx) => setUnconfirmed(!(await manage.signOut({ service }, ctx)).revoked)}
					text={t("signOutText")}
					title={t("signOutTitle", name)}
				/>
			) : null}
		</div>
	);
}

/** The one way the flows sign in. */
const METHODS = [BROWSER];
