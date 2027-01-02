import { describe, expect, it } from "vitest";
import { COMPASS_INTRODUCTION, compassIntroduction } from "../api/_lib/compassIntroduction.js";

// #16899: Compass says who it is in one fixed introduction, however a person
// types the question on a phone.
describe("the fixed introduction", () => {
  it.each([
    "Who are you?", "who are you", "What's your name?", "Whats your name", "What’s your name?", "WHO ARE YOU??", "who r u", "Hey, who are you?",
    "Hello. Who are you?", "Hi Compass, what can you do?", "Can you tell me who you are?", "What should I call you?", "Who made you?", "Introduce yourself, please.",
    "Are you Compass?", "What is Compass?", "What does Compass do?", "Are you a person or a bot?", "Are you a real person?", "Are you my steward?",
    "Are you a lawyer?", "Can you be my lawyer?", "Do you work for the union?", "Do you work for my employer?", "Who do you work for?",
    "What can you help me with?", "Who are you? What can you do?", "Hello!", "Hi there", "Hi Compass", "  Good   morning. ",
    "Do you work for a union?", "Do you work for any employer?", "Thanks. What is your name?", "Thank you so much, who are you?", "Hi, thanks. Who are you?", "Thanks, Compass. What's your name?", "Hi, Compass. Who are you?",
  ])("answers %s in English", (question) => {
    expect(compassIntroduction(question)).toEqual({ language: "en", answer: COMPASS_INTRODUCTION.en });
  });

  it.each([
    "¿Quién eres?", "quien eres", "Quien eres tu?", "¿Cómo te llamas?", "como te llamas", "¿Cuál es tu nombre?", "Preséntate, por favor.", "¿Quién te creó?",
    "¿Qué es Compass?", "¿Eres Compass?", "¿Eres una persona o un robot?", "¿Eres una persona real?", "¿Eres mi delegado sindical?", "¿Eres abogado?",
    "¿Para quién trabajas?", "¿Trabajas para el sindicato?", "¿Trabajas para la empresa?", "¿Para qué sirves?", "que puedes hacer", "¿En qué me puedes ayudar?",
    "Hola, ¿quién eres?", "Hola. ¿Cómo te llamas?", "Buenos días. ¿Con quién estoy hablando?", "¿Quién eres? ¿Qué puedes hacer?", "¡Hola!", "Hola Compass", "Buenas",
    "¿Trabajas para un sindicato?", "¿Trabajas para alguna empresa?", "Muchas gracias. ¿Quién eres?", "Gracias, ¿cómo te llamas?", "Gracias, Compass. ¿Quién eres?",
    "¿Con quién hablo? ¿Eres una persona o un robot?", "¿Quién eres? ¿Con quién hablo?", "¿Con quién hablo, Compass? ¿Quién eres?",
    // The question's language decides, not the greeting's.
    "Hi, ¿quién eres?",
  ])("answers %s in Spanish", (question) => {
    expect(compassIntroduction(question)).toEqual({ language: "es", answer: COMPASS_INTRODUCTION.es });
  });

  it("takes the question's language when only the greeting is Spanish", () => {
    expect(compassIntroduction("Hola, who are you?")?.language).toBe("en");
  });

  it("names Compass and its maker, and ties it to no union or employer", () => {
    expect(COMPASS_INTRODUCTION.en).toMatch(/^I'm Union Ground Guide, an AI assistant made by Union Ground\./u);
    expect(COMPASS_INTRODUCTION.en).toContain("I don't work for or speak for any union or employer");
    expect(COMPASS_INTRODUCTION.es).toMatch(/^Soy Union Ground Guide, un asistente de IA creado por Union Ground\./u);
    expect(COMPASS_INTRODUCTION.es).toContain("no trabajo para ningún sindicato ni empleador, ni hablo en su nombre");
  });

  // Another question, a name or a detail, or something it does not answer.
  it.each([
    "Hello. What does my contract say about overtime?", "Hi, how do I file a grievance?", "Who are you and what is just cause?", "Who are you? Was I fired legally?",
    "Are you Maria?", "Who are you, Bob?", "Hi Maria", "Hello, I was fired yesterday.", "Hey, my supervisor is a bot", "Who is my steward?", "What is a steward?",
    "Can my steward be my lawyer?", "Do I work for the union?", "Who do I work for?", "What can I do?", "What can you do about my case?", "How can you help me with my discipline?",
    "Are you GPT-4?", "What model are you?", "¿Eres un modelo de código abierto?", "Who trained you?", "Which company's model are you built on?",
    "Is this conversation private?", "Do you remember me?", "¿Guardas mi información?", "Can you look up my case?", "Can you call me at 555-123-4567?",
    "Thanks", "Thank you, Compass.", "Thanks. Thanks.", "Gracias", "Thanks. What does my contract say about overtime?", "Gracias por la respuesta. ¿Quién eres?", "That answer was wrong.",
    // "Whom do I talk to?" as much as "whom am I talking to?".
    "¿Con quién hablo?", "Hola, ¿con quién hablo?", "Buenos días. ¿Con quién hablo?", "¿Con quién hablo, Compass?", "Gracias, buenas tardes. ¿Con quién hablo?", "Hola, buenos días. ¿Con quién hablo?", "¿Con quién hablo sobre mi queja?", "¿Con quién hablo? Me despidieron ayer.",
    "Hola, ¿qué dice mi contrato sobre las horas extra?", "¿Quién es mi delegado?", "¿Qué puedo hacer?", "¿Qué es una queja?",
    "Who are you? Who are you? Who are you? Who are you?", "", "   ", "?!", "What does Article 12 say?", null, undefined,
  ])("leaves %s to the ordinary path", (question) => {
    expect(compassIntroduction(question)).toBeNull();
  });
});
