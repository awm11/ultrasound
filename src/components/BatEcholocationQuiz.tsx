import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./BatEcholocationQuiz.css";
import {
  WORKING_HELP_LEFT_SPACE,
  WORKING_HELP_TOTAL_WIDTH,
  copyAnswerSheet,
  paintWorking,
} from "./batAnswerSheet";
import { clearSavedSession, loadSavedSession, saveSession } from "./batQuizStorage";

import bat1 from "../assets/bat_1.jpg";
import bat2 from "../assets/bat_2.jpg";
import bat3 from "../assets/bat_3.jpg";
import bat4 from "../assets/bat_4.jpg";
import bat5 from "../assets/bat_5.jpg";
import bat6 from "../assets/bat_6.jpg";
import bat7 from "../assets/bat_7.jpg";
import bat8 from "../assets/bat_8.jpg";
import bat9 from "../assets/bat_9.jpg";

const BAT_IMAGES = [bat1, bat2, bat3, bat4, bat5, bat6, bat7, bat8, bat9];

const QUESTIONS = [
  {
    text: "A bat sends an ultrasonic pulse towards a moth. The echo returns 0.020 seconds later. How far away is the moth?",
    answer: 3.4,
    unit: "m",
    quantity: "distance",
    tolerance: 0.005,
  },
  {
    text: "A bat detects a beetle 5.1 m away. How long does the sound take to travel to the beetle and back?",
    answer: 30,
    unit: "ms",
    quantity: "time",
    tolerance: 0.05,
  },
  {
    text: "A bat receives an echo from a flying insect 25 ms after making its call. How far away is the insect?",
    answer: 4.25,
    unit: "m",
    quantity: "distance",
    tolerance: 0.005,
  },
  {
    text: "A person shouts towards a cliff. The echo is heard 0.8 seconds later. How far away is the cliff?",
    answer: 136,
    unit: "m",
    quantity: "distance",
    tolerance: 0.05,
  },
  {
    text: "A dolphin sends out a click in salt water. The echo returns from a fish 0.20 seconds later. The speed of sound in salt water is 1500 m/s. How far away is the fish?",
    answer: 150,
    unit: "m",
    quantity: "distance",
    tolerance: 0.05,
    speed: 1500,
  },
  {
    text: "An ultrasonic sensor detects a box 1.7 m away. How long does the sound take to travel to the box and back?",
    answer: 10,
    unit: "ms",
    quantity: "time",
    tolerance: 0.05,
  },
  {
    text: "An ultrasound scan is used to check an athlete’s injured thigh. The pulse travels 7.9 cm into the muscle and the echo returns after 0.10 ms. Calculate the speed of sound in the muscle.",
    answer: 1580,
    unit: "m/s",
    quantity: "speed",
    tolerance: 0.5,
  },
  {
    text: "A parking sensor detects a car 0.68 m away. How long does the sound take to travel to the car and back?",
    answer: 4,
    unit: "ms",
    quantity: "time",
    tolerance: 0.05,
  },
];

const WORKING_HELP = [
  { distance: "distance", time: "0.020" },
  { distance: "5.1", time: "time" },
  { distance: "distance", time: "0.025" },
  { distance: "distance", time: "0.8" },
  { distance: "distance", speed: "1500", time: "0.20" },
  { distance: "1.7", time: "time" },
  { distance: "0.079", speed: "speed", time: "0.00010" },
  { distance: "0.68", time: "time" },
];

// Every question asks for a unit: nothing is filled in for the student.
const UNIT_REQUIRED_FROM_INDEX = 0;

const UNIT_FACTORS = {
  distance: {
    m: 1,
    metre: 1,
    metres: 1,
    meter: 1,
    meters: 1,
    cm: 1e-2,
    centimetre: 1e-2,
    centimetres: 1e-2,
    centimeter: 1e-2,
    centimeters: 1e-2,
    mm: 1e-3,
    millimetre: 1e-3,
    millimetres: 1e-3,
    millimeter: 1e-3,
    millimeters: 1e-3,
    km: 1e3,
    kilometre: 1e3,
    kilometres: 1e3,
    kilometer: 1e3,
    kilometers: 1e3,
  },
  time: {
    s: 1,
    sec: 1,
    secs: 1,
    second: 1,
    seconds: 1,
    ms: 1e-3,
    msec: 1e-3,
    millisecond: 1e-3,
    milliseconds: 1e-3,
  },
  speed: {
    "m/s": 1,
    mps: 1,
    metrepersecond: 1,
    metrespersecond: 1,
    meterpersecond: 1,
    meterspersecond: 1,
  },
};

// Case-sensitive, so a capital M (mega) is not the same as m (metres or milli).
function normalizeUnit(unit) {
  return unit.replace(/μ/g, "µ").replace(/\./g, "");
}

const SPEED_IN_AIR = 340;
const SPEED_IN_WATER = 1500;

const near = (value, target, relativeTolerance = 0.02) =>
  Math.abs(value - target) <= Math.abs(target) * relativeTolerance;

// Looks for common slips behind a wrong answer that had a valid unit, and
// returns a hint, or null to fall back to the general "number is wrong".
function diagnoseWrongAnswer(question, parsed) {
  const { valueInBaseUnits: valueInBase, answerInBaseUnits: answerInBase } = parsed;

  // Right number, wrong unit (e.g. 3.4 mm for 3.4 m, or 30 s for 30 ms).
  if (Math.abs(parsed.enteredValue - question.answer) <= question.tolerance) {
    return "Check the unit.";
  }

  // Used 340 m/s instead of 1500 m/s (or the other way round). Distance is
  // proportional to speed, time inversely proportional.
  if (question.quantity === "distance" || question.quantity === "time") {
    const rightSpeed = question.speed ?? SPEED_IN_AIR;
    const wrongSpeed = rightSpeed === SPEED_IN_AIR ? SPEED_IN_WATER : SPEED_IN_AIR;
    const ratio =
      question.quantity === "distance" ? wrongSpeed / rightSpeed : rightSpeed / wrongSpeed;
    if (near(valueInBase, answerInBase * ratio)) {
      return "Check which speed of sound to use.";
    }
  }

  const outBy = (factor) =>
    near(valueInBase, answerInBase * factor) || near(valueInBase, answerInBase / factor);

  // Out by a factor of 1000 on a question that involves milliseconds.
  const involvesMs = /\d\s*ms\b/.test(question.text) || question.unit === "ms";
  if (involvesMs && outBy(1000)) {
    return "Did you convert between ms and s?";
  }

  // Out by a factor of 100 on a question that gives a length in cm.
  const involvesCm = /\d\s*cm\b/.test(question.text);
  if (involvesCm && outBy(100)) {
    return "Did you convert cm to m?";
  }

  // Neither converted: the factors of 100 and 1000 leave it out by 10.
  if (involvesCm && involvesMs && outBy(10)) {
    return "Did you convert cm to m and ms to s?";
  }

  return null;
}

// "That's a unit of time, but the question asks for a distance."
function describeWrongUnit(unitText, question) {
  const unitQuantity = Object.keys(UNIT_FACTORS).find(
    (quantity) => UNIT_FACTORS[quantity][unitText] !== undefined
  );
  if (!unitQuantity || unitQuantity === question.quantity) return "Check the unit.";
  return `That's a unit of ${unitQuantity}, but the question asks for a ${question.quantity}.`;
}

function parseAnswerQuantity(raw, question, unitRequired) {
  const normalized = String(raw ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/−/g, "-")
    .replace(/,/g, ".");
  const match = normalized.match(
    /^\+?((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z/.]+)?$/
  );

  if (!match) return { error: "invalid" };

  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return { error: "invalid" };

  const unitText = match[2] ? normalizeUnit(match[2]) : "";
  const factors = UNIT_FACTORS[question.quantity];
  const canonicalFactor = factors[normalizeUnit(question.unit)];

  if (unitRequired && !unitText) return { error: "missing-unit" };

  const enteredFactor = unitText ? factors[unitText] : canonicalFactor;
  if (enteredFactor === undefined) {
    return { error: "wrong-unit", message: describeWrongUnit(unitText, question) };
  }

  return {
    enteredValue: value,
    valueInBaseUnits: value * enteredFactor,
    answerInBaseUnits: question.answer * canonicalFactor,
    toleranceInBaseUnits: question.tolerance * canonicalFactor,
  };
}

function getCoalescedPointerSamples(event) {
  const nativeEvent = event.nativeEvent || event;
  const samples =
    typeof nativeEvent.getCoalescedEvents === "function"
      ? nativeEvent.getCoalescedEvents()
      : [];

  return samples.length ? samples : [nativeEvent];
}

// The six facts removed from the original list were 7, 8, 14, 16, 18 and 19.
const BAT_FACTS = [
  "Bats are the only mammals capable of true powered flight.",
  "There are more than 1,400 species of bat in the world.",
  "Bats live on every continent except Antarctica.",
  "The scientific name for the bat group, Chiroptera, means “hand-wing”. Their wings are supported by elongated finger bones.",
  "Bats have existed for more than 50 million years.",
  "Bats are not blind. Many have very sensitive vision that works well in dim light.",
  "When an echolocating bat closes in on an insect, it can make its calls faster and faster in a “feeding buzz”.",
  "Different bat species have different call patterns. Scientists can record bat calls to help identify and study them.",
  "Some bats eat insects, some eat fruit or nectar, and some species even catch fish.",
  "Only three of the world’s 1,400+ bat species are vampire bats that feed on blood.",
  "Some bats are important pollinators. They carry pollen between flowers while feeding on nectar.",
  "Lesser long-nosed bats can have tongues as long as their bodies, which they use to drink nectar from cactus and agave flowers.",
  "Baby bats are called pups.",
  "One exceptionally long-lived Siberian bat was recaptured at least 41 years after it was first banded.",
];

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createRewardPlan() {
  const pictures = shuffle(BAT_IMAGES).slice(0, QUESTIONS.length);
  const facts = shuffle(BAT_FACTS).slice(0, QUESTIONS.length);

  return QUESTIONS.map((_, index) => ({
    afterQuestion: index + 1,
    image: pictures[index],
    fact: facts[index],
  }));
}


let SESSION_CACHE = null;

const HELP_DELAY_MS = 10000;
const WRONG_NUMBER_FEEDBACK = "The unit is right, but the number is wrong.";

// Number keypad, 4 columns: 1-9 and 0 on the left, ⌫ (two rows tall), − and . down the right.
const KEYPAD_KEYS = ["1", "2", "3", "backspace", "4", "5", "6", "7", "8", "9", "-", "0", "."];
// Unit keys, mixed up so they don't spell out the answer. "M" is a distractor (units are case-sensitive).
const UNIT_KEYS = ["m", "s", "c", "/", "k", "M", "backspace"];
const UNIT_KEY_SET = new Set(UNIT_KEYS.filter((key) => key !== "backspace"));
const MAX_UNIT_LENGTH = 5;

function getSession() {
  if (!SESSION_CACHE) {
    SESSION_CACHE = {
      rewardPlan: createRewardPlan(),
      currentIndex: 0,
      answers: QUESTIONS.map(() => ""),
      units: QUESTIONS.map(() => ""),
      checked: QUESTIONS.map(() => false),
      correct: QUESTIONS.map(() => false),
      swapped: false,
      activeReward: null,
      seenRewards: [],
      drawings: QUESTIONS.map(() => []),
      autoShowBatPictures: true,
      wrongAttempts: QUESTIONS.map(() => 0),
      workingHelpShown: QUESTIONS.map(() => false),
      attempted: QUESTIONS.map(() => false),
      workingSize: null,
    };
    // Pick up where the student left off after a refresh or closed window.
    Object.assign(SESSION_CACHE, loadSavedSession(QUESTIONS.length) || {});
  }

  SESSION_CACHE.attempted ??= QUESTIONS.map(() => false);

  SESSION_CACHE.wrongAttempts ??= QUESTIONS.map(() => 0);
  SESSION_CACHE.workingHelpShown ??= QUESTIONS.map(() => false);
  SESSION_CACHE.units ??= QUESTIONS.map(() => "");

  return SESSION_CACHE;
}

function SwapIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7h11" />
      <path d="m15 4 3 3-3 3" />
      <path d="M17 17H6" />
      <path d="m9 14-3 3 3 3" />
    </svg>
  );
}

export default function BatEcholocationQuiz(props) {
  // Changing the key remounts the quiz with a fresh session after "Start again".
  const [sessionKey, setSessionKey] = useState(0);
  return (
    <BatEcholocationQuizSession
      key={sessionKey}
      {...props}
      onRestart={() => setSessionKey((key) => key + 1)}
    />
  );
}

function BatEcholocationQuizSession({ onFinish, onRewardChange, onRestart }) {
  // Module-level session state survives closing/reopening the component and is cleared by a page refresh.
  const sessionRef = useRef(getSession());
  const session = sessionRef.current;
  const rewardPlan = session.rewardPlan;

  const [currentIndex, setCurrentIndex] = useState(session.currentIndex);

  // "Help me get started" appears after a short think on each question.
  const [helpReady, setHelpReady] = useState(false);
  useEffect(() => {
    setHelpReady(false);
    const timer = window.setTimeout(() => setHelpReady(true), HELP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [currentIndex]);
  const [answers, setAnswers] = useState(() => [...session.answers]);
  const [units, setUnits] = useState(() => [...session.units]);
  const [checked, setChecked] = useState(() => [...session.checked]);
  const [correct, setCorrect] = useState(() => [...session.correct]);
  const [feedback, setFeedback] = useState({ type: "", text: "" });
  const [swapped, setSwapped] = useState(session.swapped);
  const [activeReward, setActiveReward] = useState(session.activeReward);
  const [autoShowBatPictures, setAutoShowBatPictures] = useState(
    session.autoShowBatPictures
  );
  const [pictureRevealed, setPictureRevealed] = useState(
    session.autoShowBatPictures
  );
  const [wrongAttempts, setWrongAttempts] = useState(() => [
    ...session.wrongAttempts,
  ]);
  const [workingHelpShown, setWorkingHelpShown] = useState(() => [
    ...session.workingHelpShown,
  ]);
  const [attempted, setAttempted] = useState(() => [...session.attempted]);
  const [copyStatus, setCopyStatus] = useState("");
  const copyStatusTimerRef = useRef(null);

  const seenRewardsRef = useRef(new Set(session.seenRewards));
  const drawingsRef = useRef(session.drawings);
  const workingHelpShownRef = useRef(session.workingHelpShown);
  const currentIndexRef = useRef(session.currentIndex);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef(null);
  const helpScrollAnimationRef = useRef(null);

  const canvasRef = useRef(null);
  const layoutWrapRef = useRef(null);
  const questionSideRef = useRef(null);
  const workSideRef = useRef(null);
  const swapButtonRef = useRef(null);
  const answerInputRef = useRef(null);

  const currentQuestion = QUESTIONS[currentIndex];
  const answerUnitRequired = currentIndex >= UNIT_REQUIRED_FROM_INDEX;
  const score = useMemo(() => correct.filter(Boolean).length, [correct]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
    session.currentIndex = currentIndex;
  }, [currentIndex, session]);

  useEffect(() => {
    session.answers = answers;
  }, [answers, session]);

  useEffect(() => {
    session.units = units;
  }, [units, session]);

  useEffect(() => {
    session.checked = checked;
  }, [checked, session]);

  useEffect(() => {
    session.correct = correct;
  }, [correct, session]);

  useEffect(() => {
    session.swapped = swapped;
  }, [swapped, session]);

  useEffect(() => {
    session.activeReward = activeReward;
  }, [activeReward, session]);

  useEffect(() => {
    onRewardChange?.(activeReward !== null);
  }, [activeReward, onRewardChange]);

  useEffect(() => {
    session.autoShowBatPictures = autoShowBatPictures;
  }, [autoShowBatPictures, session]);

  useEffect(() => {
    session.wrongAttempts = wrongAttempts;
  }, [wrongAttempts, session]);

  useEffect(() => {
    session.attempted = attempted;
  }, [attempted, session]);

  // ---- Saving progress to the browser ----
  const saveTimerRef = useRef(null);
  const saveDirtyRef = useRef(false);
  const sessionDiscardedRef = useRef(false);
  const firstSaveEffectRef = useRef(true);

  const saveNow = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!saveDirtyRef.current || sessionDiscardedRef.current) return;
    saveDirtyRef.current = false;
    saveSession(sessionRef.current);
  }, []);

  const scheduleSave = useCallback(() => {
    if (sessionDiscardedRef.current) return;
    saveDirtyRef.current = true;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(saveNow, 400);
  }, [saveNow]);

  useEffect(() => {
    // Opening the quiz isn't a change, so it doesn't extend the save's expiry.
    if (firstSaveEffectRef.current) {
      firstSaveEffectRef.current = false;
      return;
    }
    scheduleSave();
  }, [
    answers,
    units,
    checked,
    correct,
    attempted,
    wrongAttempts,
    workingHelpShown,
    currentIndex,
    swapped,
    autoShowBatPictures,
    activeReward,
    scheduleSave,
  ]);

  useEffect(() => {
    const handleHide = () => {
      if (document.visibilityState === "hidden") saveNow();
    };
    window.addEventListener("pagehide", saveNow);
    document.addEventListener("visibilitychange", handleHide);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      document.removeEventListener("visibilitychange", handleHide);
      saveNow();
    };
  }, [saveNow]);

  const handleRestart = () => {
    if (
      !window.confirm("Start again? This clears all your answers and working.")
    ) {
      return;
    }
    sessionDiscardedRef.current = true;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    clearSavedSession();
    SESSION_CACHE = null;
    onRestart?.();
  };

  useEffect(
    () => () => {
      if (copyStatusTimerRef.current) window.clearTimeout(copyStatusTimerRef.current);
    },
    []
  );

  useEffect(() => {
    session.workingHelpShown = workingHelpShown;
    workingHelpShownRef.current = workingHelpShown;
  }, [workingHelpShown, session]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const helpValues = workingHelpShownRef.current[currentIndexRef.current]
      ? WORKING_HELP[currentIndexRef.current]
      : null;
    const strokes = drawingsRef.current[currentIndexRef.current] || [];
    paintWorking(ctx, rect.width, rect.height, strokes, helpValues);
  }, []);

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    // Remember the on-screen working area size (without the help margin) so
    // "Copy my answers" can redraw every question's working at the same shape.
    sessionRef.current.workingSize = {
      width: workingHelpShownRef.current[currentIndexRef.current]
        ? rect.width / WORKING_HELP_TOTAL_WIDTH
        : rect.width,
      height: rect.height,
    };

    redraw();
  }, [redraw]);

  const positionSwapButton = useCallback(() => {
    const wrap = layoutWrapRef.current;
    const question = questionSideRef.current;
    const work = workSideRef.current;
    const button = swapButtonRef.current;

    if (!wrap || !question || !work || !button) return;

    if (window.matchMedia("(max-width: 760px)").matches) {
      button.style.left = "";
      return;
    }

    const wrapRect = wrap.getBoundingClientRect();
    const qRect = question.getBoundingClientRect();
    const wRect = work.getBoundingClientRect();

    // The centre of the physical gap between the two panels, regardless of which one is left.
    const gapLeft = Math.min(qRect.right, wRect.right);
    const gapRight = Math.max(qRect.left, wRect.left);
    button.style.left = `${(gapLeft + gapRight) / 2 - wrapRect.left}px`;
  }, []);

  useLayoutEffect(() => {
    positionSwapButton();
    resizeCanvas();
  }, [
    swapped,
    currentIndex,
    activeReward,
    workingHelpShown,
    positionSwapButton,
    resizeCanvas,
  ]);

  useEffect(() => {
    if (activeReward !== null) return undefined;

    const wrap = layoutWrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return undefined;

    const observer = new ResizeObserver(() => {
      positionSwapButton();
      resizeCanvas();
    });

    observer.observe(wrap);
    return () => observer.disconnect();
  }, [activeReward, positionSwapButton, resizeCanvas]);

  useEffect(() => {
    const handleResize = () => {
      positionSwapButton();
      resizeCanvas();
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [positionSwapButton, resizeCanvas]);

  useEffect(() => {
    if (activeReward === null) {
      requestAnimationFrame(resizeCanvas);
    }
  }, [activeReward, currentIndex, resizeCanvas]);

  useEffect(() => {
    if (helpScrollAnimationRef.current) {
      window.cancelAnimationFrame(helpScrollAnimationRef.current);
      helpScrollAnimationRef.current = null;
    }
  }, [currentIndex]);

  useEffect(
    () => () => {
      if (helpScrollAnimationRef.current) {
        window.cancelAnimationFrame(helpScrollAnimationRef.current);
      }
    },
    []
  );

  // The last "wrong" message for each question, so revisiting it repeats it.
  const wrongFeedbackRef = useRef([]);

  const showQuestionFeedback = useCallback(
    (index) => {
      if (!checked[index]) {
        setFeedback({ type: "", text: "" });
        return;
      }

      const question = QUESTIONS[index];
      if (correct[index]) {
        setFeedback({
          type: "correct",
          text: `Correct — ${question.answer} ${question.unit}.`,
        });
      } else {
        setFeedback({
          type: "wrong",
          text: wrongFeedbackRef.current[index] || WRONG_NUMBER_FEEDBACK,
        });
      }
    },
    [checked, correct]
  );

  useEffect(() => {
    showQuestionFeedback(currentIndex);
  }, [currentIndex, showQuestionFeedback]);

  const setCurrentAnswerValue = useCallback(
    (value) => {
      setAnswers((previous) => {
        const next = [...previous];
        next[currentIndex] = value;
        return next;
      });

      setChecked((previous) => {
        const next = [...previous];
        next[currentIndex] = false;
        return next;
      });

      setCorrect((previous) => {
        const next = [...previous];
        next[currentIndex] = false;
        return next;
      });

      setFeedback({ type: "", text: "" });
    },
    [currentIndex]
  );

  const handleAnswerChange = (event) => {
    setCurrentAnswerValue(event.target.value);
  };

  const setCurrentUnitValue = useCallback(
    (value) => {
      const normalized = String(value ?? "")
        .replace(/\s+/g, "")
        .slice(0, MAX_UNIT_LENGTH);
      setUnits((previous) => {
        const next = [...previous];
        next[currentIndex] = normalized;
        return next;
      });
      setChecked((previous) => {
        const next = [...previous];
        next[currentIndex] = false;
        return next;
      });
      setCorrect((previous) => {
        const next = [...previous];
        next[currentIndex] = false;
        return next;
      });
      setFeedback({ type: "", text: "" });
    },
    [currentIndex]
  );

  // Number keypad: digits, a decimal point, and a minus key that switches the sign at the front.
  const handleKeypadPress = (key) => {
    const current = String(answers[currentIndex] ?? "").replace(",", ".").replace(/−/g, "-");

    if (key === "backspace") {
      setCurrentAnswerValue(current.slice(0, -1));
      return;
    }

    if (key === "-") {
      setCurrentAnswerValue(current.startsWith("-") ? current.slice(1) : `-${current}`);
      return;
    }

    if (key === ".") {
      if (current.includes(".")) return;
      setCurrentAnswerValue(current && current !== "-" ? `${current}.` : `${current}0.`);
      return;
    }

    if (!/^\d$/.test(key)) return;
    if (current.replace(/\D/g, "").length >= 5) return;

    setCurrentAnswerValue(
      current === "0" ? key : current === "-0" ? `-${key}` : `${current}${key}`
    );
  };

  const handleUnitPress = (key) => {
    const current = String(units[currentIndex] ?? "").replace(/\s+/g, "");
    if (key === "backspace") {
      setCurrentUnitValue(current.slice(0, -1));
      return;
    }
    if (current.length >= MAX_UNIT_LENGTH) return;
    setCurrentUnitValue(`${current}${key}`);
  };

  // Units can also be typed on a keyboard while the unit box is focused.
  const handleUnitKeyDown = (event) => {
    const key = event.key === "M" ? "M" : event.key.toLowerCase();
    if (key.length === 1 && UNIT_KEY_SET.has(key)) {
      handleUnitPress(key);
      event.preventDefault();
    } else if (event.key === "Backspace") {
      handleUnitPress("backspace");
      event.preventDefault();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.closest("form")?.requestSubmit();
    }
  };

  const handleClearAnswer = () => {
    setCurrentAnswerValue("");
    setCurrentUnitValue("");
  };

  const handleCheckAnswer = async (event) => {
    event.preventDefault();

    const rawNumber = String(answers[currentIndex] ?? "").trim().replace(/−/g, "-");
    const rawUnit = answerUnitRequired ? String(units[currentIndex] ?? "").trim() : "";

    if (!rawNumber) {
      setFeedback({ type: "wrong", text: "Type your number first." });
      return;
    }

    if (rawNumber.startsWith("-") && Number(rawNumber.slice(1)) !== 0) {
      setFeedback({
        type: "wrong",
        text: "Check the sign: distances, times and speeds here can't be negative.",
      });
      return;
    }

    const answerText = answerUnitRequired ? `${rawNumber} ${rawUnit}` : rawNumber;

    const parsedAnswer = parseAnswerQuantity(
      answerText,
      currentQuestion,
      answerUnitRequired
    );

    if (parsedAnswer.error) {
      const errorText =
        parsedAnswer.error === "missing-unit"
          ? "What's the unit?"
          : parsedAnswer.error === "wrong-unit"
            ? parsedAnswer.message
            : "That doesn't look like a number.";
      setFeedback({
        type: "wrong",
        text: errorText,
      });
      return;
    }

    const isCorrect =
      Math.abs(
        parsedAnswer.valueInBaseUnits - parsedAnswer.answerInBaseUnits
      ) <= parsedAnswer.toleranceInBaseUnits;

    setChecked((previous) => {
      const next = [...previous];
      next[currentIndex] = true;
      return next;
    });

    setAttempted((previous) => {
      if (previous[currentIndex]) return previous;
      const next = [...previous];
      next[currentIndex] = true;
      return next;
    });

    setCorrect((previous) => {
      const next = [...previous];
      next[currentIndex] = isCorrect;
      return next;
    });

    // Reaching a wrong answer here means the unit was a valid one for this
    // quantity, so either point at a likely slip or say the number is wrong.
    const wrongText = isCorrect
      ? ""
      : diagnoseWrongAnswer(currentQuestion, parsedAnswer) || WRONG_NUMBER_FEEDBACK;
    wrongFeedbackRef.current[currentIndex] = wrongText;

    setFeedback(
      isCorrect
        ? {
            type: "correct",
            text: `Correct — ${currentQuestion.answer} ${currentQuestion.unit}.`,
          }
        : { type: "wrong", text: wrongText }
    );

    if (!isCorrect) {
      setWrongAttempts((previous) => {
        const next = [...previous];
        next[currentIndex] += 1;
        return next;
      });
    }
  };

  const handleShowWorkingHelp = () => {
    if (currentIndex >= WORKING_HELP.length) return;

    setWorkingHelpShown((previous) => {
      const next = [...previous];
      next[currentIndex] = true;
      workingHelpShownRef.current = next;
      return next;
    });
    window.requestAnimationFrame(() => {
      const workpad = canvasRef.current?.parentElement;
      resizeCanvas();

      if (!workpad) return;
      const startScroll = Math.max(0, workpad.scrollWidth - workpad.clientWidth);
      workpad.scrollLeft = startScroll;

      if (helpScrollAnimationRef.current) {
        window.cancelAnimationFrame(helpScrollAnimationRef.current);
      }

      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        workpad.scrollLeft = 0;
        return;
      }

      const duration = 1500;
      const startTime = performance.now();
      const animateScroll = (now) => {
        const progress = Math.min(1, (now - startTime) / duration);
        const eased =
          progress < 0.5
            ? 4 * progress * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 3) / 2;
        workpad.scrollLeft = startScroll * (1 - eased);

        if (progress < 1) {
          helpScrollAnimationRef.current = window.requestAnimationFrame(animateScroll);
        } else {
          helpScrollAnimationRef.current = null;
        }
      };

      helpScrollAnimationRef.current = window.requestAnimationFrame(animateScroll);
    });
  };

  const moveToQuestion = (index) => {
    setCurrentIndex(index);
  };

  const handlePrevious = () => {
    if (currentIndex > 0) moveToQuestion(currentIndex - 1);
  };

  const handleNext = () => {
    if (!correct[currentIndex]) return;

    const completedQuestion = currentIndex + 1;

    if (!seenRewardsRef.current.has(completedQuestion)) {
      seenRewardsRef.current.add(completedQuestion);
      session.seenRewards = [...seenRewardsRef.current];
      setPictureRevealed(autoShowBatPictures);
      setActiveReward(completedQuestion - 1);
      return;
    }

    if (currentIndex < QUESTIONS.length - 1) {
      moveToQuestion(currentIndex + 1);
    }
  };

  const handleContinueReward = () => {
    if (activeReward === null) return;

    const completedQuestion = rewardPlan[activeReward].afterQuestion;
    setActiveReward(null);

    if (completedQuestion < QUESTIONS.length) {
      moveToQuestion(completedQuestion);
    }
  };

  const handleReview = () => {
    setActiveReward(null);
    moveToQuestion(0);
  };

  const getCanvasPoint = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const helpIsVisible = workingHelpShownRef.current[currentIndexRef.current];
    const renderedX = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width)
    );
    const logicalX = helpIsVisible
      ? renderedX * WORKING_HELP_TOTAL_WIDTH - WORKING_HELP_LEFT_SPACE
      : renderedX;

    return {
      x: Math.max(-WORKING_HELP_LEFT_SPACE, Math.min(1, logicalX)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const isEraserEvent = (event) =>
    event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) === 32);

  const touchPointsRef = useRef(new Map());
  const touchScrollRef = useRef(null);
  const activeStrokeInfoRef = useRef(null);

  const getScrollContainer = (element) => {
    for (let node = element?.parentElement; node; node = node.parentElement) {
      const { overflowY } = window.getComputedStyle(node);
      if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight) {
        return node;
      }
    }
    return document.scrollingElement || document.documentElement;
  };

  const getTouchMidpoint = () => {
    const points = [...touchPointsRef.current.values()].slice(0, 2);
    return {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2,
    };
  };

  const startTouchScroll = () => {
    const canvas = canvasRef.current;
    const info = activeStrokeInfoRef.current;
    const stroke = activeStrokeRef.current;

    // The first finger has usually left a short mark by the time the second
    // lands: remove it, unless it's a deliberate stroke drawn for a while.
    if (stroke && info?.pointerType === "touch") {
      const strokes = drawingsRef.current[currentIndexRef.current];
      const index = strokes.indexOf(stroke);
      if (index !== -1 && performance.now() - info.startedAt < 300) {
        strokes.splice(index, 1);
        redraw();
      }
      // Keep this finger's pointer capture: once the quiz scrolls it may no
      // longer be over the canvas, and its moves still need to reach us.
      drawingRef.current = false;
      activeStrokeRef.current = null;
      activeStrokeInfoRef.current = null;
      scheduleSave();
    }

    touchScrollRef.current = {
      container: getScrollContainer(canvas),
      last: getTouchMidpoint(),
    };
  };

  const handlePointerDown = (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    if (event.pointerType === "touch") {
      touchPointsRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      if (touchScrollRef.current || touchPointsRef.current.size >= 2) {
        canvas.setPointerCapture(event.pointerId);
        if (!touchScrollRef.current) startTouchScroll();
        else if (touchPointsRef.current.size >= 2) {
          // A finger rejoined mid-gesture: measure from here to avoid a jump.
          touchScrollRef.current.last = getTouchMidpoint();
        }
        return;
      }
    }

    drawingRef.current = true;
    canvas.setPointerCapture(event.pointerId);

    const stroke = {
      mode: isEraserEvent(event) ? "erase" : "draw",
      points: [getCanvasPoint(event)],
    };

    activeStrokeRef.current = stroke;
    activeStrokeInfoRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startedAt: performance.now(),
    };
    drawingsRef.current[currentIndexRef.current].push(stroke);
    redraw();
  };

  const handlePointerMove = (event) => {
    if (event.pointerType === "touch" && touchPointsRef.current.has(event.pointerId)) {
      touchPointsRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      const gesture = touchScrollRef.current;
      if (gesture) {
        if (touchPointsRef.current.size >= 2) {
          const midpoint = getTouchMidpoint();
          gesture.container.scrollBy(
            gesture.last.x - midpoint.x,
            gesture.last.y - midpoint.y
          );
          gesture.last = midpoint;
        }
        return;
      }
    }

    if (!drawingRef.current || !activeStrokeRef.current) return;
    if (activeStrokeInfoRef.current?.pointerId !== event.pointerId) return;
    const points = getCoalescedPointerSamples(event).map(getCanvasPoint);
    activeStrokeRef.current.points.push(...points);
    redraw();
  };

  const handlePointerEnd = (event) => {
    const canvas = canvasRef.current;
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }

    if (event.pointerType === "touch") {
      touchPointsRef.current.delete(event.pointerId);
      if (touchScrollRef.current) {
        // Stay in scroll mode until every finger has lifted, so the last
        // finger off the screen doesn't start drawing.
        if (touchPointsRef.current.size === 0) touchScrollRef.current = null;
        else if (touchPointsRef.current.size >= 2) {
          touchScrollRef.current.last = getTouchMidpoint();
        }
        return;
      }
    }

    if (activeStrokeInfoRef.current?.pointerId !== event.pointerId) return;
    drawingRef.current = false;
    activeStrokeRef.current = null;
    activeStrokeInfoRef.current = null;
    scheduleSave();
  };

  // Safety net: if the browser takes a finger away without a pointerup,
  // forget it so a stale finger can't leave the canvas stuck in scroll mode.
  const handleLostPointerCapture = (event) => {
    if (event.pointerType !== "touch" || !touchPointsRef.current.has(event.pointerId)) return;
    touchPointsRef.current.delete(event.pointerId);
    if (touchScrollRef.current && touchPointsRef.current.size === 0) {
      touchScrollRef.current = null;
    }
  };

  const clearWorking = () => {
    drawingsRef.current[currentIndexRef.current] = [];
    session.drawings = drawingsRef.current;
    drawingRef.current = false;
    activeStrokeRef.current = null;
    redraw();
    scheduleSave();
  };

  const attemptedCount = attempted.filter(Boolean).length;

  const getAnswerText = (index) => {
    const question = QUESTIONS[index];
    const number = String(answers[index] ?? "").trim();
    const unit = String(units[index] ?? "").trim();
    if (!number) return "";
    if (index < UNIT_REQUIRED_FROM_INDEX) return `${number} ${question.unit}`;
    return `${number} ${unit}`.trim();
  };

  const handleCopyAnswers = async () => {
    if (!attemptedCount) return;

    const entries = QUESTIONS.map((question, index) => ({ question, index }))
      .filter(({ index }) => attempted[index])
      .map(({ question, index }) => ({
        number: index + 1,
        text: question.text,
        answerText: getAnswerText(index),
        status: correct[index] ? "correct" : checked[index] ? "wrong" : "unchecked",
        wrongAttempts: wrongAttempts[index],
        helpUsed: workingHelpShown[index],
        strokes: drawingsRef.current[index] || [],
        helpValues: workingHelpShown[index] ? WORKING_HELP[index] : null,
      }));

    const when = new Date().toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });

    if (copyStatusTimerRef.current) window.clearTimeout(copyStatusTimerRef.current);
    setCopyStatus("working");

    let result;
    try {
      result = await copyAnswerSheet({
        title: "Bat echolocation: echo calculations",
        subtitle: `distance = ½ × speed × time · speed of sound in air = 340 m/s · ${when}`,
        entries,
        totalQuestions: QUESTIONS.length,
        baseSize: session.workingSize || { width: 640, height: 420 },
        footer: "alexmoorephysics.com/ultrasound",
      });
    } catch {
      result = "failed";
    }

    setCopyStatus(result);
    copyStatusTimerRef.current = window.setTimeout(() => setCopyStatus(""), 3000);
  };

  const copyButtonLabel =
    copyStatus === "working"
      ? "Copying…"
      : copyStatus === "copied"
        ? "Copied ✓"
        : copyStatus === "downloaded"
          ? "Saved as image ✓"
          : copyStatus === "failed"
            ? "Couldn't copy, try again"
            : "Copy my answers";

  const copyAnswersButton = attemptedCount ? (
    <button
      type="button"
      className={`batQuiz__button batQuiz__copyAnswers ${
        copyStatus === "copied" || copyStatus === "downloaded" ? "is-done" : ""
      }`}
      onClick={handleCopyAnswers}
      disabled={copyStatus === "working"}
      title="Copy a picture of your questions, answers and working"
    >
      <svg className="batQuiz__copyIcon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="8" y="3" width="8" height="4" rx="1.2" />
        <path d="M8 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H16" />
        <path d="m9 14 2 2 4-4" />
      </svg>
      <span aria-live="polite">{copyButtonLabel}</span>
    </button>
  ) : null;

  const reward = activeReward === null ? null : rewardPlan[activeReward];
  const isFinalReward = reward?.afterQuestion === QUESTIONS.length;

  return (
    <div className="batQuiz">
      {activeReward === null ? (
        <>
          <section className="batQuiz__top">
            <div className="batQuiz__topRow">
              <div className="batQuiz__formulaGroup">
                <div className="batQuiz__eyebrow">Echo calculations</div>
                <div
                  className={`batQuiz__formula ${currentIndex >= 3 ? "is-hidden" : ""}`}
                  aria-hidden={currentIndex >= 3}
                >
                  distance = ½ × speed × time
                </div>
              </div>

              <div className="batQuiz__topMeta">
                <div className="batQuiz__speed">
                  Speed of sound = <strong>{currentQuestion.quantity === "speed" ? "?" : `${currentQuestion.speed ?? 340} m/s`}</strong>
                </div>
                <div className="batQuiz__progress">
                  Question {currentIndex + 1} of {QUESTIONS.length}
                </div>
                <div className="batQuiz__dots" aria-hidden="true">
                  {QUESTIONS.map((_, index) => (
                    <span
                      key={index}
                      className={`batQuiz__dot ${index === currentIndex ? "is-active" : ""}`}
                    />
                  ))}
                </div>
                {attemptedCount > 0 || answers.some(Boolean) || currentIndex > 0 ? (
                  <button
                    type="button"
                    className="batQuiz__restart"
                    onClick={handleRestart}
                  >
                    Start again
                  </button>
                ) : null}
              </div>
            </div>

            <div className="batQuiz__echoNote">
              The echo time is the total time taken for the sound to travel to the object and back.
            </div>
          </section>

          <section className="batQuiz__quizArea">
            <div className="batQuiz__layoutWrap" ref={layoutWrapRef}>
              <div className={`batQuiz__layout ${swapped ? "is-swapped" : ""}`}>
                <section className="batQuiz__questionPanel" ref={questionSideRef}>
                  <div className="batQuiz__questionLabel">Question</div>
                  <h2 className="batQuiz__questionText">{currentQuestion.text}</h2>

                  <form
                    className={`batQuiz__answerPanel ${
                      feedback.type === "correct" ? "has-correct-feedback" : ""
                    }`}
                    onSubmit={handleCheckAnswer}
                  >
                    <div className="batQuiz__answerLabel">Your answer</div>

                    <div className="batQuiz__answerGrid">
                      <div className="batQuiz__numCol">
                        <label className="batQuiz__colLabel" htmlFor="bat-quiz-answer">
                          Number
                        </label>
                        <input
                          ref={answerInputRef}
                          id="bat-quiz-answer"
                          className="batQuiz__answerInput batQuiz__typeInput"
                          type="text"
                          // The on-screen keypad has every key needed, so stop tablets
                          // opening their own keyboard. Physical keyboards still type.
                          inputMode="none"
                          enterKeyHint="done"
                          autoComplete="off"
                          autoCapitalize="off"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="0"
                          value={answers[currentIndex]}
                          onChange={handleAnswerChange}
                        />
                        <div className="batQuiz__keypad" aria-label="Number keypad">
                          {KEYPAD_KEYS.map((key) => (
                            <button
                              key={key}
                              type="button"
                              className={`batQuiz__keypadKey${
                                key === "backspace" ? " is-action is-back" : ""
                              }${key === "0" ? " is-zero" : ""}`}
                              aria-label={
                                key === "backspace"
                                  ? "Backspace"
                                  : key === "."
                                    ? "Decimal point"
                                    : key === "-"
                                      ? "Minus sign"
                                      : key
                              }
                              onClick={() => handleKeypadPress(key)}
                            >
                              {key === "backspace" ? "⌫" : key === "-" ? "−" : key}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="batQuiz__unitCol">
                        <div className="batQuiz__colLabel" id="bat-quiz-unit-label">
                          Unit
                        </div>
                        {answerUnitRequired ? (
                          <>
                            <div
                              className={`batQuiz__unitBox ${units[currentIndex] ? "" : "is-empty"}`}
                              tabIndex={0}
                              role="textbox"
                              aria-labelledby="bat-quiz-unit-label"
                              aria-live="polite"
                              onKeyDown={handleUnitKeyDown}
                            >
                              {units[currentIndex] || "unit"}
                            </div>
                            <div className="batQuiz__unitKeys" aria-label="Unit keys">
                              {UNIT_KEYS.map((key) => (
                                <button
                                  key={key}
                                  type="button"
                                  className={`batQuiz__unitKey${
                                    key === "backspace" ? " is-action is-back" : ""
                                  }`}
                                  aria-label={
                                    key === "backspace"
                                      ? "Delete last unit letter"
                                      : key === "/"
                                        ? "per (slash)"
                                        : key
                                  }
                                  onClick={() => handleUnitPress(key)}
                                >
                                  {key === "backspace" ? "⌫" : key}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="batQuiz__unit">{currentQuestion.unit}</div>
                        )}
                      </div>
                    </div>

                    {feedback.text ? (
                      <div
                        className={`batQuiz__feedback batQuiz__feedback--${feedback.type}`}
                        role="status"
                        aria-live="polite"
                      >
                        {feedback.text}
                      </div>
                    ) : null}

                    <div className="batQuiz__actions">
                      <button
                        type="button"
                        className="batQuiz__answerClearButton"
                        onClick={handleClearAnswer}
                        disabled={!answers[currentIndex] && !units[currentIndex]}
                        aria-label="Clear your answer"
                      >
                        ✕ Clear
                      </button>

                      {currentIndex < WORKING_HELP.length &&
                      !correct[currentIndex] &&
                      (helpReady || workingHelpShown[currentIndex]) ? (
                        <button
                          type="button"
                          className="batQuiz__stuckButton"
                          style={{
                            backgroundColor: "#4F46E5",
                            borderColor: "#3730A3",
                            color: "#FFFFFF",
                          }}
                          aria-pressed={workingHelpShown[currentIndex]}
                          onClick={handleShowWorkingHelp}
                        >
                          Help me get started
                        </button>
                      ) : null}

                      <button className="batQuiz__button batQuiz__button--cyan batQuiz__check" type="submit">
                        Check answer
                      </button>
                    </div>
                  </form>
                </section>

                <section className="batQuiz__workPanel" ref={workSideRef}>
                  <div
                    className={`batQuiz__workpad ${
                      workingHelpShown[currentIndex] ? "has-working-help" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="batQuiz__workClear"
                      onClick={clearWorking}
                      aria-label="Clear working for this question"
                    >
                      Clear
                    </button>
                    <canvas
                      ref={canvasRef}
                      className="batQuiz__canvas"
                      aria-label="Working out area"
                      onPointerDown={handlePointerDown}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerEnd}
                      onPointerCancel={handlePointerEnd}
                      onLostPointerCapture={handleLostPointerCapture}
                    />
                  </div>
                </section>
              </div>

              <button
                ref={swapButtonRef}
                className="batQuiz__swap"
                type="button"
                aria-label="Swap question and working out sides"
                aria-pressed={swapped}
                title="Swap sides"
                onClick={() => setSwapped((value) => !value)}
              >
                <SwapIcon />
              </button>
            </div>

            <div className="batQuiz__nav">
              <button
                type="button"
                className="batQuiz__button batQuiz__button--ghost"
                disabled={currentIndex === 0}
                onClick={handlePrevious}
              >
                ← Previous question
              </button>

              {copyAnswersButton}

              <button
                type="button"
                className="batQuiz__button batQuiz__button--cyan"
                disabled={!correct[currentIndex]}
                onClick={handleNext}
              >
                {currentIndex === QUESTIONS.length - 1 ? "Finish →" : "Next question →"}
              </button>
            </div>
          </section>
        </>
      ) : (
        <section className="batQuiz__rewardPanel">
          <div className="batQuiz__rewardLayout">
            <div className="batQuiz__rewardImageWrap">
              {pictureRevealed ? (
                <img className="batQuiz__rewardImage" src={reward.image} alt="Bat reward" />
              ) : (
                <button
                  type="button"
                  className="batQuiz__showPictureButton"
                  onClick={() => setPictureRevealed(true)}
                >
                  Show bat picture
                </button>
              )}
            </div>

            <div className="batQuiz__rewardContent">
              <div className="batQuiz__rewardEyebrow">
                {isFinalReward ? "Challenge complete" : `${reward.afterQuestion} questions complete`}
              </div>
              <h2 className="batQuiz__rewardTitle">{isFinalReward ? "Well done!" : "Nice work!"}</h2>

              <p className="batQuiz__rewardProgress">
                {isFinalReward
                  ? `You completed all ${QUESTIONS.length} questions. Score: ${score} / ${QUESTIONS.length}`
                  : `You have completed ${reward.afterQuestion} of ${QUESTIONS.length} questions.`}
              </p>

              <div className="batQuiz__factBox">
                <div className="batQuiz__factLabel">Bat fact</div>
                <div className="batQuiz__factText">{reward.fact}</div>
              </div>

              <div className="batQuiz__rewardActions">
                {autoShowBatPictures ? (
                  <button
                    type="button"
                    className="batQuiz__button batQuiz__button--ghost"
                    onClick={() => setAutoShowBatPictures(false)}
                  >
                    No more bat pictures please
                  </button>
                ) : null}
                {!isFinalReward ? (
                  <button
                    type="button"
                    className="batQuiz__button batQuiz__button--cyan"
                    onClick={handleContinueReward}
                  >
                    Continue →
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="batQuiz__button batQuiz__button--ghost"
                      onClick={handleReview}
                    >
                      Review questions
                    </button>
                    {copyAnswersButton}
                    {onFinish ? (
                      <button
                        type="button"
                        className="batQuiz__button batQuiz__button--cyan"
                        onClick={onFinish}
                      >
                        Finish
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
