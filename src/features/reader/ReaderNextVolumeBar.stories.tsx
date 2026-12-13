import type { Meta, StoryObj } from "@storybook/react";
import { ReaderNextVolumeBar } from "./ReaderNextVolumeBar";

const meta: Meta<typeof ReaderNextVolumeBar> = {
  title: "Reader/ReaderNextVolumeBar",
  component: ReaderNextVolumeBar,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="relative h-screen w-screen bg-black">
        <Story />
      </div>
    ),
  ],
  args: {
    isVisible: true,
    nextVolumeLabel: "第02巻",
    disabled: false,
    onNavigateNextVolume: () => {},
    onDismiss: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderNextVolumeBar>;

/** 最終ページ未到達または非表示条件時の非表示状態 */
export const Hidden: Story = {
  name: "次の巻バー（非表示）",
  tags: ["skip-vrt"],
  args: {
    isVisible: false,
  },
};

/** 最終ページ到達時に下部中央へ表示されるフローティングバー */
export const Visible: Story = {
  name: "次の巻バー（表示）",
  args: {
    isVisible: true,
    nextVolumeLabel: "第02巻",
  },
};

/** 長い巻ラベルでも375px幅で安全に省略表示される状態 */
export const LongLabel: Story = {
  name: "次の巻バー（長大巻ラベル省略）",
  args: {
    isVisible: true,
    nextVolumeLabel:
      "第12巻 特装版 とても長いサブタイトル付きのボリュームラベル完全版",
  },
};

/** 保存中・遷移中の操作ロック無効化状態 */
export const Disabled: Story = {
  name: "次の巻バー（無効化）",
  args: {
    isVisible: true,
    nextVolumeLabel: "第02巻",
    disabled: true,
  },
};
