// The interface a later phase may implement. No SDK and no network call exists.
export interface AiExplanationRequest {
  findingFingerprint: string;
}

export type AiExplanation = { status: "disabled" };

export interface AiProvider {
  explain(request: AiExplanationRequest): Promise<AiExplanation>;
}

export const disabledAiProvider: AiProvider = {
  explain: async () => ({ status: "disabled" }),
};
