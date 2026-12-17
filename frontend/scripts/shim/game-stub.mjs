// Pengganti kelas Game untuk auth-check.mjs: mencatat siapa yang "masuk kantor".
export class Game {
  constructor(root, user) {
    (globalThis.__entered ||= []).push(user);
    this.me = user;
  }
  openEmail(opts) { (globalThis.__emailPrompts ||= []).push(opts); }
}
