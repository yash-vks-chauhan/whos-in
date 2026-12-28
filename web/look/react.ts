// The shared components of the design read React from the window. This file has to load before them.
import * as React from 'react';
import * as ReactDOM from 'react-dom';

Object.assign(window, { React, ReactDOM });
