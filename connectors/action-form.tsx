// The form of an agent's ask to send or change something (`ActionRequest`), in the conversation's card, the Inbox and
// the sheet alike: the service, the tool and every argument whole, as plain text, never drawn as Markdown or HTML and
// never cut. Allow runs that one call; Decline tells the agent so.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/p4/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/p4/v1/web";
import styles from "./connectors.module.css";
import type { ActionRequest } from "./contract.ts";
import { messages, serviceName } from "./messages.ts";

/** The form's props: the request's input and its empty answer. */
type Props = RequestFormProps<Static<typeof ActionRequest.input>, Static<typeof ActionRequest.answer>>;

/** The request's line in the card, the Inbox row and the sheet: "Slack: <tool>". */
export function ActionDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return t("requestLine", serviceName(input.service), input.tool);
}

/** The form: see the file's head. */
export function ActionForm({ input, canAnswer, pending, refreshing, failed, answer, decline }: Props) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" data-connector-action={input.tool} gap="small">
			<Text>{t("requestAccount", serviceName(input.service))}</Text>
			{input.fields.length === 0 ? (
				<Text>{t("requestEmpty")}</Text>
			) : (
				<dl className={styles.fields}>
					{input.fields.map(({ name, value }) => (
						<div key={name}>
							<dt className={styles.name}>{name}</dt>
							<dd className={styles.value}>{value}</dd>
						</div>
					))}
				</dl>
			)}
			{failed ? <ErrorLine text={t("requestFailed")} /> : null}
			{canAnswer || refreshing ? (
				<Stack align="end">
					<Stack align="center" direction="row" gap="small" wrap="wrap">
						<Button disabled={pending || refreshing} hierarchy="tertiary" onClick={() => void decline()}>
							{t("requestDecline")}
						</Button>
						<Button
							data-connector-allow=""
							disabled={refreshing}
							onClick={() => void answer({})}
							pending={pending}
						>
							{t("requestAllow")}
						</Button>
					</Stack>
				</Stack>
			) : null}
		</Stack>
	);
}
