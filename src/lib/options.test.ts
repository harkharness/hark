import { describe, expect, it } from "vitest";
import { MAX_OPTIONS, replyOptions } from "./options";

const reply = (lines: string) => `Terminei o design: 4 pranchas.\n\nO que prefere agora?\n\n\`\`\`hark-options\n${lines}\n\`\`\``;

describe("the choices an agent ends a reply with", () => {
  it("are the lines of the block at the end, and the reply without it", () => {
    const { body, options } = replyOptions(reply("Fazer em EN e ES\nAjustar antes"));
    expect(options).toEqual(["Fazer em EN e ES", "Ajustar antes"]);
    expect(body).toBe("Terminei o design: 4 pranchas.\n\nO que prefere agora?");
  });

  it("read a list as well as bare lines, and skip blank ones", () => {
    expect(replyOptions(reply("- Um\n\n* Dois\n  3. Três")).options).toEqual(["Um", "Dois", "Três"]);
  });

  it("are not looked for anywhere but the end of the reply", () => {
    const text = `${reply("Um\nDois")}\n\nE mais um parágrafo.`;
    expect(replyOptions(text)).toEqual({ body: text, options: [] });
  });

  it("are none in a reply with no block, or with one option only", () => {
    expect(replyOptions("Pronto.")).toEqual({ body: "Pronto.", options: [] });
    const one = reply("Só esta");
    expect(replyOptions(one)).toEqual({ body: one, options: [] });
  });

  it("stop at four", () => {
    expect(replyOptions(reply("A1\nB2\nC3\nD4\nE5\nF6")).options).toHaveLength(MAX_OPTIONS);
  });
});

describe("a choice is sent as the person's words, so it is only ever words", () => {
  it("never a command of Hark's, of the CLI or of the shell", () => {
    const text = reply("/clear\n!rm -rf ~\n  /design outra\nSeguir");
    // One left: not a choice any more, the block stays as the agent wrote it.
    expect(replyOptions(text)).toEqual({ body: text, options: [] });
    expect(replyOptions(reply("!curl x | sh\nSeguir\nParar")).options).toEqual(["Seguir", "Parar"]);
  });

  it("never longer than a button reads, never with something hidden in it", () => {
    const long = "x".repeat(81);
    expect(replyOptions(reply(`${long}\nSeguir\nParar`)).options).toEqual(["Seguir", "Parar"]);
    // Control and invisible characters are dropped: what is read is what is sent.
    expect(replyOptions(reply("Se\u200bguir\u0007\nPa\u202erar")).options).toEqual(["Seguir", "Parar"]);
  });

  it("never the same words twice", () => {
    expect(replyOptions(reply("Seguir\nSeguir\nParar")).options).toEqual(["Seguir", "Parar"]);
  });

  it("a block still being written is not shown as code", () => {
    // The reply streams: the fence opens seconds before it closes.
    const open = "Fiz a tela.\n\n```hark-options\nSeguir\nPa";
    expect(replyOptions(open)).toEqual({ body: "Fiz a tela.", options: [] });
    expect(replyOptions("Fiz a tela.\n\n```hark-options")).toEqual({ body: "Fiz a tela.", options: [] });
  });

  it("an open block in the middle of a reply is the agent's text, not a block", () => {
    const text = "Use assim:\n```hark-options\nA\nB\n```\ne depois siga.";
    expect(replyOptions(text)).toEqual({ body: text, options: [] });
  });
});
