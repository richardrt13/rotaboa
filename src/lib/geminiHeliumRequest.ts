export function buildGeminiHeliumRequest(
  systemInstruction: string,
  input: string,
  schema: Record<string, unknown>,
) {
  const toJsonSchema = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(toJsonSchema);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        key === 'type' && typeof child === 'string' ? child.toLowerCase() : toJsonSchema(child),
      ]),
    );
  };

  return {
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input,
    generation_config: { thinking_level: 'medium' },
    response_format: { type: 'text', mime_type: 'application/json', schema: toJsonSchema(schema) },
  };
}
