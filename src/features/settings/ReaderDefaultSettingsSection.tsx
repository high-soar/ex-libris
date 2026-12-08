import type { ReactNode } from "react";
import type { ReaderSettings } from "../../webgl/types";

export interface ReaderDefaultSettingsSectionProps {
  readonly settings: ReaderSettings;
  readonly isSaving: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly onChangeSettings: (next: ReaderSettings) => void;
  readonly onResetToDefaults: () => void;
  readonly onSave: () => void;
}

export function ReaderDefaultSettingsSection(
  _props: ReaderDefaultSettingsSectionProps,
): ReactNode {
  return <section data-testid="reader-default-settings-section" />;
}
