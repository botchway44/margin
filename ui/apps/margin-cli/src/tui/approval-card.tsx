// The question for a shell command. The FULL command is shown, wrapped (never cut with an ellipsis), with newlines written `\n` and other control characters
// `\xNN` (`safeCommand`, done before it reached the state). The keys are listed here; the answer is taken by the keyboard handler in `app.tsx`, not by this component.
import { Box, Text } from "ink";
import { useEffect, type ReactElement } from "react";
import type { Approval } from "./state.js";

export function ApprovalCard({ approval, onShown, columns }: { approval: Approval; onShown: (id: number) => void; columns: number }): ReactElement {
  // keys count only once this card is on screen: anything typed before it appeared was meant for something else
  useEffect(() => onShown(approval.id), [approval.id]);

  return (
    <Box borderColor="yellow" borderStyle="round" flexDirection="column" paddingX={1} width={columns}>
      <Text bold color="yellow">
        run this command?
      </Text>
      <Text wrap="wrap">{approval.command}</Text>
      <Text dimColor wrap="wrap">{`folder: ${approval.folder}`}</Text>
      {approval.flagged === null ? null : <Text color="yellow" wrap="wrap">{`flagged: ${approval.flagged}`}</Text>}
      <Text wrap="wrap">
        <Text bold>[y]</Text> once   <Text bold>[a]</Text> always this command   <Text bold>[n]</Text> no (Esc)
      </Text>
    </Box>
  );
}
