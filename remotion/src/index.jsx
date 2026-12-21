import React from "react";
import { Composition, Still, registerRoot } from "remotion";
import { Short } from "./Short.jsx";
import { Poster } from "./Poster.jsx";

// The timeline and the file names are passed in by render.mjs.
const empty = { timeline: null, files: {}, safe: null };
const Root = () => (
  <>
    <Composition id="Short" component={Short} width={1080} height={1920} fps={30} durationInFrames={900}
      defaultProps={empty}
      calculateMetadata={({ props }) => (props.timeline
        ? { durationInFrames: props.timeline.frames, fps: props.timeline.fps } : {})} />
    <Composition id="Long" component={Short} width={1920} height={1080} fps={30} durationInFrames={9000}
      defaultProps={empty}
      calculateMetadata={({ props }) => (props.timeline
        ? { durationInFrames: props.timeline.frames, fps: props.timeline.fps } : {})} />
    <Still id="Thumb" component={Poster} width={1920} height={1080} defaultProps={{ ...empty, tall: false }} />
    <Still id="Cover" component={Poster} width={1080} height={1920} defaultProps={{ ...empty, tall: true }} />
  </>
);

registerRoot(Root);
