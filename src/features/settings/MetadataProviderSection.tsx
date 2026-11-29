import type { ReactNode } from "react";

export interface MetadataProviderSectionProps {
  readonly hasGoogleBooksApiKey: boolean;
  readonly apiKeyInput: string;
  readonly isSaving: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly onChangeApiKeyInput: (value: string) => void;
  readonly onSaveApiKey: () => void;
  readonly onClearApiKey: () => void;
}

export function MetadataProviderSection(
  _props: MetadataProviderSectionProps,
): ReactNode {
  return null;
}
