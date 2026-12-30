"use client";

import { createContext } from "react";

/** True inside the scrolling-row layout of the Testimonials block, so a card there clips a long quote and the grid's cards do not. */
export const TestimonialRowContext = createContext(false);
