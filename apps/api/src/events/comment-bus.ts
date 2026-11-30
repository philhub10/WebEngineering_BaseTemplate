import { EventEmitter } from 'node:events';
import type { CommentEvent } from '../schemas/comment-event.js';

const UNLIMITED = 0;

export type CommentListener = (event: CommentEvent) => void;

export class CommentBus {
  private readonly emitter = new EventEmitter().setMaxListeners(UNLIMITED);

  publish(event: CommentEvent): void {
    this.emitter.emit(event.bearId, event);
  }

  subscribe(bearId: string, listener: CommentListener): () => void {
    this.emitter.on(bearId, listener);
    return () => {
      this.emitter.off(bearId, listener);
    };
  }
}
