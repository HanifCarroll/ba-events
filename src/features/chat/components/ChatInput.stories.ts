import type { Meta, StoryObj } from "@storybook/sveltekit";
import { expect, fn, waitFor } from "storybook/test";

import type { SpeechRecognitionLike } from "#features/chat/lib/speech-recognition.ts";
import * as m from "#paraglide/messages.js";

import {
  createSpeechRecognition,
  ensureOnDeviceLanguagePack,
  getRecognitionMode,
} from "../../../../.storybook/mocks/speech.ts";
import ChatInput from "./ChatInput.svelte";

const meta = {
  title: "Chat/ChatInput",
  component: ChatInput,
  tags: ["autodocs"],
  args: {
    onSend: fn(),
    onStop: fn(),
    disabled: false,
    canStop: false,
    emphasized: false,
  },
} satisfies Meta<typeof ChatInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    const send = canvas.getByRole("button", { name: m.chat_send() });
    await expect(send).toBeDisabled();
    await userEvent.type(input, "   ");
    await expect(send).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.clear(input);
  },
};
export const PopulatedMultiline: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    await userEvent.type(input, "Jazz{Shift>}{Enter}{/Shift}San Telmo");
    await expect(input).toHaveValue("Jazz\nSan Telmo");
    await expect(
      canvas.getByRole("button", { name: m.chat_send() })
    ).toBeEnabled();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};
export const EnterSubmits: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    await userEvent.type(input, "  Jazz en San Telmo  ");
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        isComposing: true,
      })
    );
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledTimes(1);
    await expect(args.onSend).toHaveBeenCalledWith("Jazz en San Telmo");
    await expect(input).toHaveValue("");
  },
};
export const ButtonSubmits: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    await userEvent.type(input, "  Jazz  ");
    await userEvent.click(canvas.getByRole("button", { name: m.chat_send() }));
    await expect(args.onSend).toHaveBeenCalledTimes(1);
    await expect(args.onSend).toHaveBeenCalledWith("Jazz");
    await expect(input).toHaveValue("");
  },
};
export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    await expect(input).toBeDisabled();
    await userEvent.type(input, "Jazz{Enter}");
    await expect(input).toHaveValue("");
    await expect(
      canvas.getByRole("button", { name: m.chat_send() })
    ).toBeDisabled();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};
export const StopAvailable: Story = {
  args: { disabled: true, canStop: true },
  play: async ({ canvas, userEvent, args }) => {
    await expect(
      canvas.queryByRole("button", { name: m.chat_send() })
    ).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: m.chat_stop_response() })
    );
    await expect(args.onStop).toHaveBeenCalledTimes(1);
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};
export const Emphasized: Story = {
  args: { emphasized: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(m.home_composer_label())).toBeVisible();
    await expect(
      canvas.getByRole("textbox", { name: m.chat_input_label() })
    ).toBeVisible();
  },
};
export const UnsupportedDictation: Story = {
  play: async ({ canvas }) => {
    const microphone = canvas.getByRole("button", { name: m.chat_dictate() });
    await expect(microphone).toBeDisabled();
    await expect(microphone).toHaveAttribute(
      "title",
      m.chat_dictate_unsupported()
    );
  },
};

export const DictationPreparationCancelled: Story = {
  beforeEach: () => {
    getRecognitionMode.mockReturnValue("on-device");
    ensureOnDeviceLanguagePack.mockImplementation(() => new Promise(() => {}));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: m.chat_dictate() })
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: m.chat_stop_dictating() })
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: m.chat_dictate() })
      ).toHaveAttribute("aria-pressed", "false")
    );
    await expect(createSpeechRecognition).not.toHaveBeenCalled();
  },
};

export const DictationFinalResultAndStop: Story = {
  beforeEach: () => {
    getRecognitionMode.mockReturnValue("cloud");
    createSpeechRecognition.mockImplementation((): SpeechRecognitionLike => ({
      lang: "",
      continuous: false,
      interimResults: true,
      maxAlternatives: 1,
      start: fn(),
      stop: fn(),
      abort: fn(),
      onresult: null,
      onerror: null,
      onend: null,
    }));
  },
  play: async ({ canvas, userEvent, args }) => {
    const input = canvas.getByRole("textbox", { name: m.chat_input_label() });
    await userEvent.type(input, "Tonight");
    await userEvent.click(
      canvas.getByRole("button", { name: m.chat_dictate() })
    );
    await waitFor(async () => {
      await expect(createSpeechRecognition).toHaveBeenCalledOnce();
    });
    const recognition = createSpeechRecognition.mock.results[0].value!;
    await userEvent.click(
      canvas.getByRole("button", { name: m.chat_stop_dictating() })
    );
    await expect(recognition.stop).toHaveBeenCalledOnce();
    recognition.onresult!({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "jazz" } }],
    });
    recognition.onend!();
    await waitFor(async () => {
      await expect(input).toHaveValue("Tonight jazz");
    });
    await userEvent.click(canvas.getByRole("button", { name: m.chat_send() }));
    await expect(args.onSend).toHaveBeenCalledWith("Tonight jazz");
    await expect(recognition.abort).toHaveBeenCalledOnce();
  },
};
