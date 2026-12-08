import type { ReactNode } from "react";
import type { ReadingDirection } from "../../webgl/types";

export interface ReaderTapZoneDiagramProps {
  readonly readingDirection: ReadingDirection;
  readonly showTempSpreadHint?: boolean;
}

export function ReaderTapZoneDiagram({
  readingDirection,
  showTempSpreadHint: _showTempSpreadHint = true,
}: ReaderTapZoneDiagramProps): ReactNode {
  return (
    <div
      data-testid="reader-tap-zone-diagram"
      data-reading-direction={readingDirection}
    />
  );
}
