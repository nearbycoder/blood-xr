export class Plucker {
  constructor(folder, home) { this.folder = folder; }
  async make(id, got, say) { say({ stage: 'picture' }); }
}
