// Same self-scoped consent value and verified readback as the phone apps.
export function createPulseScorePreferenceApi(client, userId) {
  async function load() {
    const { data, error } = await client.from("member_profiles").select("pulse_score_visible").eq("id", userId).single();
    if (error) throw error;
    if (typeof data?.pulse_score_visible !== "boolean") throw new Error("Score preference unavailable");
    return data.pulse_score_visible;
  }
  return {
    load,
    async save(visible) {
      const { error } = await client.rpc("update_my_member_profile", {
        p_expected_user_id: userId, p_fields: { pulse_score_visible: visible },
      });
      if (error) throw error;
      const saved = await load();
      if (saved !== visible) throw new Error("Score preference not confirmed");
      return saved;
    },
  };
}
