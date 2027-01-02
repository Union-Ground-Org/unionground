import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { recordFormOpening } from "../../lib/memberFileOpening.js";
import { templateFromDbRow } from "../../lib/formTemplates.js";
import { formTemplateScope, missingTemplateScopeColumn } from "../../lib/formTemplateScope.js";

export const CONVERSATION_ITEM_BODY_MAX = 4000;
const kinds = new Set(["task", "form"]);

async function result(request) {
  const { data, error } = await withLoadDeadline(() => request());
  if (error) throw error;
  if (data == null) throw new Error("Conversation item response unavailable");
  return data;
}

export function createConversationItemsApi(client, scopeKey = "", { onSend = null, selectedHat = "member" } = {}) {
  if (!client) return null;
  const item = (kind, id, locale = "en") => {
    if (!kinds.has(kind)) return Promise.reject(new Error("Unsupported item"));
    return result(() => client.rpc("get_conversation_named_item", { p_kind: kind, p_id: id, p_locale: locale }));
  };
  return {
    scopeKey,
    item,
    // Opening a form stays in the conversation under the selected hat. All
    // content is read fresh through existing RLS and sealed-content readers;
    // the message reference itself still contains metadata only. An open window
    // reads again every 30 seconds and passes what it shows (`held`): the row,
    // and with it the access, is read each time; an encrypted form's answers
    // only when the row names another version of them, because our server writes
    // an entry in the member's access history each time it opens them.
    form: (id, locale = "en", held = null) => withLoadDeadline(async () => {
      const metadata = await item("form", id, locale);
      if (!metadata.id) throw new Error("Form unavailable");
      const columns = "id,template_key,template_version,status,answers";
      const read = (fields) => client.from("member_forms").select(fields).eq("id", id).maybeSingle();
      let response = await read(`${columns},template_scope`);
      if (missingTemplateScopeColumn(response.error)) response = await read(columns);
      if (response.error) throw response.error;
      const row = response.data;
      if (!row?.id) throw new Error("Form unavailable");
      const scope = formTemplateScope(row);
      const templates = await result(() => {
        let query = client.from("form_templates")
          .select("key,version,organization_id,label_en,label_es,blurb_en,blurb_es,icon,points,field_schema,is_platform_seed")
          .eq("key", row.template_key).eq("version", row.template_version);
        if (scope) query = scope === "platform" ? query.is("organization_id", null) : query.eq("organization_id", scope);
        return query.limit(2);
      });
      if (templates.length !== 1) throw new Error("Form template unavailable");
      const { hydrateSealedFormAnswers } = await import("../../lib/memberApi.js");
      const version = row.answers?.sealed === true ? row.answers.dataVersion ?? null : null;
      const unchanged = version && held?.item?.id === id && held.answersVersion === version;
      const opened = unchanged ? held : (await hydrateSealedFormAnswers(client, [row]))(row);
      return { item: metadata, template: templateFromDbRow(templates[0], locale), answers: opened.answers,
        answersUnavailable: Boolean(opened.answersUnavailable), ...(opened.dataVersion || unchanged ? { answersVersion: opened.dataVersion ?? version } : {}) };
    }),
    // Read by somebody else, the form's member gets an entry in their
    // access history first. One's own form asks for none.
    recordFormOpening: (id) => withLoadDeadline(async () => {
      const session = await client.auth?.getSession?.();
      await recordFormOpening(client, id, session?.data?.session?.user?.id ?? null);
    }),
    items: ({ query = "", kind = null, cursor = null, locale = "en" } = {}) => result(() => client.rpc("list_conversation_named_items", {
      p_query: query, p_kind: kind, p_after: cursor, p_locale: locale,
    })),
    conversations: async (cursor = null) => {
      const page = await result(() => client.rpc("list_item_share_conversations", { p_after: cursor, p_selected_hat: selectedHat }));
      return { ...page, items: (page.items || []).filter(destination => destination.kind === "peer"
        || destination.surface === "member" || selectedHat === "steward" && destination.surface === "steward") };
    },
    send: (request) => {
      const dispatch = ({ kind, conversationId, body, item = null, operationId }) => {
        if (item && !kinds.has(item.kind)) return Promise.reject(new Error("Unsupported item"));
        return result(() => client.rpc("send_conversation_named_item", {
          p_source_kind: kind, p_conversation_id: conversationId, p_body: body,
          p_item_kind: item?.kind ?? null, p_item_id: item?.id ?? null, p_operation_id: operationId, p_selected_hat: selectedHat,
        }));
      };
      return onSend ? onSend(request, dispatch, scopeKey) : dispatch(request);
    },
    cards: async (kind, ids, locale = "en") => {
      const cards = [];
      let after = null;
      do {
        const page = await result(() => client.rpc("read_conversation_named_items", {
          p_source_kind: kind, p_message_ids: ids, p_locale: locale, p_after: after,
        }));
        cards.push(...page.cards);
        after = page.nextCursor;
      } while (after);
      return { cards };
    },
  };
}

export const conversationItemHref = (kind, id, surface = "member") => kind === "private" && surface === "steward"
  ? `/m/steward?thread=${encodeURIComponent(id)}`
  : `/m/messages?${kind === "peer" ? "peerConversation" : "conversation"}=${encodeURIComponent(id)}`;
