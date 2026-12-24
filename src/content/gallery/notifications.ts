// Written by `pnpm gallery:fixtures` from src/lib/gallery/notification-samples.ts through each kind's real message builder. Do not edit by hand:
// change the sample, run the command and review the diff (tests/lib/gallery-notification-fixtures.test.ts fails on any difference).
import type { NotificationFixture } from "@/lib/gallery/notification-samples";

export const NOTIFICATION_FIXTURES = [
  {
    "kind": "prickle_checkin",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Twenty minutes before",
        "description": "Sent about 20 minutes before a prickle starts; a banner in the Hub until the prickle ends.",
        "message": {
          "text": "Ready for Sprint Prickle in ~20 min? Check in: how are you feeling, and what do you need from it?",
          "url": "https://hub.quillandcup.com/my-prickles/history?checkin=sample-prickle",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "*Sprint Prickle* starts in about 20 minutes. Overall, how do you feel?"
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_checkin:sample-prickle:pleasant_before",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:1",
                  "text": {
                    "type": "plain_text",
                    "text": "Very bad"
                  },
                  "value": "1"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:2",
                  "text": {
                    "type": "plain_text",
                    "text": "Bad"
                  },
                  "value": "2"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:3",
                  "text": {
                    "type": "plain_text",
                    "text": "Okay"
                  },
                  "value": "3"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:4",
                  "text": {
                    "type": "plain_text",
                    "text": "Good"
                  },
                  "value": "4"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:5",
                  "text": {
                    "type": "plain_text",
                    "text": "Very good"
                  },
                  "value": "5"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:skip",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip"
                  },
                  "value": "skip"
                }
              ]
            },
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "How's your energy?"
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_checkin:sample-prickle:energy_before",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:1",
                  "text": {
                    "type": "plain_text",
                    "text": "Very low"
                  },
                  "value": "1"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:2",
                  "text": {
                    "type": "plain_text",
                    "text": "Low"
                  },
                  "value": "2"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:3",
                  "text": {
                    "type": "plain_text",
                    "text": "Medium"
                  },
                  "value": "3"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:4",
                  "text": {
                    "type": "plain_text",
                    "text": "High"
                  },
                  "value": "4"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:5",
                  "text": {
                    "type": "plain_text",
                    "text": "Very high"
                  },
                  "value": "5"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:skip",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip"
                  },
                  "value": "skip"
                }
              ]
            },
            {
              "type": "section",
              "block_id": "prickle_checkin:sample-prickle:emotion_before",
              "text": {
                "type": "mrkdwn",
                "text": "Name the feeling \n_(Feeling Wheel by Gloria Willcox)_"
              },
              "accessory": {
                "type": "static_select",
                "action_id": "prickle_checkin_answer",
                "placeholder": {
                  "type": "plain_text",
                  "text": "Type or pick a feeling"
                },
                "option_groups": [
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Mad"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Mad"
                        },
                        "value": "mad"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hurt"
                        },
                        "value": "hurt"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Jealous"
                        },
                        "value": "jealous"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hostile"
                        },
                        "value": "hostile"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Selfish"
                        },
                        "value": "selfish"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Angry"
                        },
                        "value": "angry"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Frustrated"
                        },
                        "value": "frustrated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Rage"
                        },
                        "value": "rage"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Furious"
                        },
                        "value": "furious"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hateful"
                        },
                        "value": "hateful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Irritated"
                        },
                        "value": "irritated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Critical"
                        },
                        "value": "critical"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Skeptical"
                        },
                        "value": "skeptical"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Scared"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Scared"
                        },
                        "value": "scared"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Rejected"
                        },
                        "value": "rejected"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bewildered"
                        },
                        "value": "bewildered"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Confused"
                        },
                        "value": "confused"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Discouraged"
                        },
                        "value": "discouraged"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Helpless"
                        },
                        "value": "helpless"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Insignificant"
                        },
                        "value": "insignificant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Submissive"
                        },
                        "value": "submissive"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Weak"
                        },
                        "value": "weak"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Insecure"
                        },
                        "value": "insecure"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Foolish"
                        },
                        "value": "foolish"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Anxious"
                        },
                        "value": "anxious"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Embarrassed"
                        },
                        "value": "embarrassed"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Joyful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Joyful"
                        },
                        "value": "joyful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Excited"
                        },
                        "value": "excited"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Daring"
                        },
                        "value": "daring"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Vibrant"
                        },
                        "value": "vibrant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Fascinating"
                        },
                        "value": "fascinating"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Energetic"
                        },
                        "value": "energetic"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Stimulating"
                        },
                        "value": "stimulating"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Playful"
                        },
                        "value": "playful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Amused"
                        },
                        "value": "amused"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Creative"
                        },
                        "value": "creative"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Extravagant"
                        },
                        "value": "extravagant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Aware"
                        },
                        "value": "aware"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Delightful"
                        },
                        "value": "delightful"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Powerful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Powerful"
                        },
                        "value": "powerful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Proud"
                        },
                        "value": "proud"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Cheerful"
                        },
                        "value": "cheerful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Respected"
                        },
                        "value": "respected"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Satisfied"
                        },
                        "value": "satisfied"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Appreciated"
                        },
                        "value": "appreciated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Valuable"
                        },
                        "value": "valuable"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hopeful"
                        },
                        "value": "hopeful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Worthwhile"
                        },
                        "value": "worthwhile"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Important"
                        },
                        "value": "important"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Intelligent"
                        },
                        "value": "intelligent"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Faithful"
                        },
                        "value": "faithful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Confident"
                        },
                        "value": "confident"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Peaceful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Peaceful"
                        },
                        "value": "peaceful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Nurturing"
                        },
                        "value": "nurturing"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Thankful"
                        },
                        "value": "thankful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Trusting"
                        },
                        "value": "trusting"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sentimental"
                        },
                        "value": "sentimental"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Loving"
                        },
                        "value": "loving"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Serene"
                        },
                        "value": "serene"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Intimate"
                        },
                        "value": "intimate"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Responsive"
                        },
                        "value": "responsive"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Thoughtful"
                        },
                        "value": "thoughtful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Relaxed"
                        },
                        "value": "relaxed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Content"
                        },
                        "value": "content"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Pensive"
                        },
                        "value": "pensive"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Sad"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sad"
                        },
                        "value": "sad"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sleepy"
                        },
                        "value": "sleepy"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Apathetic"
                        },
                        "value": "apathetic"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bored"
                        },
                        "value": "bored"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Inferior"
                        },
                        "value": "inferior"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Lonely"
                        },
                        "value": "lonely"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Inadequate"
                        },
                        "value": "inadequate"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Depressed"
                        },
                        "value": "depressed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Miserable"
                        },
                        "value": "miserable"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Ashamed"
                        },
                        "value": "ashamed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Stupid"
                        },
                        "value": "stupid"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Guilty"
                        },
                        "value": "guilty"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bashful"
                        },
                        "value": "bashful"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Not now"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Skip this question"
                        },
                        "value": "skip"
                      }
                    ]
                  }
                ]
              }
            },
            {
              "type": "section",
              "block_id": "prickle_checkin:sample-prickle:need",
              "text": {
                "type": "mrkdwn",
                "text": "Choose your intention: what do you need most from this session?"
              },
              "accessory": {
                "type": "static_select",
                "action_id": "prickle_checkin_answer",
                "placeholder": {
                  "type": "plain_text",
                  "text": "Choose your intention"
                },
                "options": [
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Momentum · Get words down"
                    },
                    "value": "momentum"
                  },
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Deep focus · Heads-down, no distractions"
                    },
                    "value": "deep_focus"
                  },
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Accountability · Just show up and do something"
                    },
                    "value": "accountability"
                  },
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Company · Work alongside people, fill my cup"
                    },
                    "value": "company"
                  },
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Unstuck · Talk it through or brainstorm"
                    },
                    "value": "unstuck"
                  },
                  {
                    "text": {
                      "type": "plain_text",
                      "text": "Skip this question"
                    },
                    "value": "skip"
                  }
                ]
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_dismiss:checkin:sample-prickle",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_submit",
                  "style": "primary",
                  "text": {
                    "type": "plain_text",
                    "text": "Submit"
                  },
                  "value": "checkin:sample-prickle"
                },
                {
                  "type": "button",
                  "action_id": "prickle_dismiss",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip check-in"
                  },
                  "value": "checkin:sample-prickle"
                }
              ]
            },
            {
              "type": "context",
              "elements": [
                {
                  "type": "mrkdwn",
                  "text": "Optional. Answers save to your <https://hub.quillandcup.com/my-prickles/history?checkin=sample-prickle|check-in for this prickle>, which only you and the admins can see."
                }
              ]
            },
            {
              "type": "actions",
              "elements": [
                {
                  "type": "button",
                  "text": {
                    "type": "plain_text",
                    "text": "Join the prickle on Zoom"
                  },
                  "url": "https://zoom.example.com/j/0000000000"
                }
              ]
            },
            {
              "type": "context",
              "elements": [
                {
                  "type": "mrkdwn",
                  "text": "Meeting ID: 000 0000 0000 · Passcode: example"
                }
              ]
            }
          ],
          "ref": "sample-prickle",
          "timeSensitiveUntil": "2026-12-28T16:20:00.000Z",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "prickle_checkout",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Near the end",
        "description": "Sent a few minutes before a prickle ends; a banner for a few hours afterwards.",
        "message": {
          "text": "Checking out of Sprint Prickle: did you get what you came for?",
          "url": "https://hub.quillandcup.com/my-prickles/history?checkout=sample-prickle",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Checking out of *Sprint Prickle*: Did you get what you came for?"
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_checkin:sample-prickle:intention_met",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:1",
                  "text": {
                    "type": "plain_text",
                    "text": "Not at all"
                  },
                  "value": "1"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:2",
                  "text": {
                    "type": "plain_text",
                    "text": "A little"
                  },
                  "value": "2"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:3",
                  "text": {
                    "type": "plain_text",
                    "text": "Somewhat"
                  },
                  "value": "3"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:4",
                  "text": {
                    "type": "plain_text",
                    "text": "Mostly"
                  },
                  "value": "4"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:5",
                  "text": {
                    "type": "plain_text",
                    "text": "Completely"
                  },
                  "value": "5"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:skip",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip"
                  },
                  "value": "skip"
                }
              ]
            },
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "And now: Overall, how do you feel?"
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_checkin:sample-prickle:pleasant_after",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:1",
                  "text": {
                    "type": "plain_text",
                    "text": "Very bad"
                  },
                  "value": "1"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:2",
                  "text": {
                    "type": "plain_text",
                    "text": "Bad"
                  },
                  "value": "2"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:3",
                  "text": {
                    "type": "plain_text",
                    "text": "Okay"
                  },
                  "value": "3"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:4",
                  "text": {
                    "type": "plain_text",
                    "text": "Good"
                  },
                  "value": "4"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:5",
                  "text": {
                    "type": "plain_text",
                    "text": "Very good"
                  },
                  "value": "5"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:skip",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip"
                  },
                  "value": "skip"
                }
              ]
            },
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "How's your energy?"
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_checkin:sample-prickle:energy_after",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:1",
                  "text": {
                    "type": "plain_text",
                    "text": "Very low"
                  },
                  "value": "1"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:2",
                  "text": {
                    "type": "plain_text",
                    "text": "Low"
                  },
                  "value": "2"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:3",
                  "text": {
                    "type": "plain_text",
                    "text": "Medium"
                  },
                  "value": "3"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:4",
                  "text": {
                    "type": "plain_text",
                    "text": "High"
                  },
                  "value": "4"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:5",
                  "text": {
                    "type": "plain_text",
                    "text": "Very high"
                  },
                  "value": "5"
                },
                {
                  "type": "button",
                  "action_id": "prickle_checkin_answer:skip",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip"
                  },
                  "value": "skip"
                }
              ]
            },
            {
              "type": "section",
              "block_id": "prickle_checkin:sample-prickle:emotion_after",
              "text": {
                "type": "mrkdwn",
                "text": "Name the feeling \n_(Feeling Wheel by Gloria Willcox)_"
              },
              "accessory": {
                "type": "static_select",
                "action_id": "prickle_checkin_answer",
                "placeholder": {
                  "type": "plain_text",
                  "text": "Type or pick a feeling"
                },
                "option_groups": [
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Mad"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Mad"
                        },
                        "value": "mad"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hurt"
                        },
                        "value": "hurt"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Jealous"
                        },
                        "value": "jealous"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hostile"
                        },
                        "value": "hostile"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Selfish"
                        },
                        "value": "selfish"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Angry"
                        },
                        "value": "angry"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Frustrated"
                        },
                        "value": "frustrated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Rage"
                        },
                        "value": "rage"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Furious"
                        },
                        "value": "furious"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hateful"
                        },
                        "value": "hateful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Irritated"
                        },
                        "value": "irritated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Critical"
                        },
                        "value": "critical"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Skeptical"
                        },
                        "value": "skeptical"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Scared"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Scared"
                        },
                        "value": "scared"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Rejected"
                        },
                        "value": "rejected"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bewildered"
                        },
                        "value": "bewildered"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Confused"
                        },
                        "value": "confused"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Discouraged"
                        },
                        "value": "discouraged"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Helpless"
                        },
                        "value": "helpless"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Insignificant"
                        },
                        "value": "insignificant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Submissive"
                        },
                        "value": "submissive"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Weak"
                        },
                        "value": "weak"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Insecure"
                        },
                        "value": "insecure"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Foolish"
                        },
                        "value": "foolish"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Anxious"
                        },
                        "value": "anxious"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Embarrassed"
                        },
                        "value": "embarrassed"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Joyful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Joyful"
                        },
                        "value": "joyful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Excited"
                        },
                        "value": "excited"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Daring"
                        },
                        "value": "daring"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Vibrant"
                        },
                        "value": "vibrant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Fascinating"
                        },
                        "value": "fascinating"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Energetic"
                        },
                        "value": "energetic"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Stimulating"
                        },
                        "value": "stimulating"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Playful"
                        },
                        "value": "playful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Amused"
                        },
                        "value": "amused"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Creative"
                        },
                        "value": "creative"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Extravagant"
                        },
                        "value": "extravagant"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Aware"
                        },
                        "value": "aware"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Delightful"
                        },
                        "value": "delightful"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Powerful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Powerful"
                        },
                        "value": "powerful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Proud"
                        },
                        "value": "proud"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Cheerful"
                        },
                        "value": "cheerful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Respected"
                        },
                        "value": "respected"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Satisfied"
                        },
                        "value": "satisfied"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Appreciated"
                        },
                        "value": "appreciated"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Valuable"
                        },
                        "value": "valuable"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Hopeful"
                        },
                        "value": "hopeful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Worthwhile"
                        },
                        "value": "worthwhile"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Important"
                        },
                        "value": "important"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Intelligent"
                        },
                        "value": "intelligent"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Faithful"
                        },
                        "value": "faithful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Confident"
                        },
                        "value": "confident"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Peaceful"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Peaceful"
                        },
                        "value": "peaceful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Nurturing"
                        },
                        "value": "nurturing"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Thankful"
                        },
                        "value": "thankful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Trusting"
                        },
                        "value": "trusting"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sentimental"
                        },
                        "value": "sentimental"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Loving"
                        },
                        "value": "loving"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Serene"
                        },
                        "value": "serene"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Intimate"
                        },
                        "value": "intimate"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Responsive"
                        },
                        "value": "responsive"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Thoughtful"
                        },
                        "value": "thoughtful"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Relaxed"
                        },
                        "value": "relaxed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Content"
                        },
                        "value": "content"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Pensive"
                        },
                        "value": "pensive"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Sad"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sad"
                        },
                        "value": "sad"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Sleepy"
                        },
                        "value": "sleepy"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Apathetic"
                        },
                        "value": "apathetic"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bored"
                        },
                        "value": "bored"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Inferior"
                        },
                        "value": "inferior"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Lonely"
                        },
                        "value": "lonely"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Inadequate"
                        },
                        "value": "inadequate"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Depressed"
                        },
                        "value": "depressed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Miserable"
                        },
                        "value": "miserable"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Ashamed"
                        },
                        "value": "ashamed"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Stupid"
                        },
                        "value": "stupid"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Guilty"
                        },
                        "value": "guilty"
                      },
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Bashful"
                        },
                        "value": "bashful"
                      }
                    ]
                  },
                  {
                    "label": {
                      "type": "plain_text",
                      "text": "Not now"
                    },
                    "options": [
                      {
                        "text": {
                          "type": "plain_text",
                          "text": "Skip this question"
                        },
                        "value": "skip"
                      }
                    ]
                  }
                ]
              }
            },
            {
              "type": "actions",
              "block_id": "prickle_dismiss:checkout:sample-prickle",
              "elements": [
                {
                  "type": "button",
                  "action_id": "prickle_submit",
                  "style": "primary",
                  "text": {
                    "type": "plain_text",
                    "text": "Submit"
                  },
                  "value": "checkout:sample-prickle"
                },
                {
                  "type": "button",
                  "action_id": "prickle_dismiss",
                  "text": {
                    "type": "plain_text",
                    "text": "Skip check-out"
                  },
                  "value": "checkout:sample-prickle"
                }
              ]
            },
            {
              "type": "context",
              "elements": [
                {
                  "type": "mrkdwn",
                  "text": "Optional. Answers save to your <https://hub.quillandcup.com/my-prickles/history?checkout=sample-prickle|check-out for this prickle>, which only you and the admins can see."
                }
              ]
            }
          ],
          "ref": "sample-prickle",
          "timeSensitiveUntil": "2026-12-28T18:05:00.000Z",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "intro_nudge",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Weekly nudge",
        "description": "For a new member, until they have said hello.",
        "message": {
          "title": "Say hello in #start-here",
          "text": "Say hello in #start-here! A few lines about what you write and what you're working on is plenty, and it's the easiest way to meet other Hedgies.",
          "url": "https://quillandcup.slack.com/app_redirect?channel=C0SAMPLE000",
          "linkLabel": "Open #start-here in Slack",
          "ref": "intro",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "prickle_nudge",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "first",
        "label": "First prickle",
        "description": "For a member with nothing on their calendar yet.",
        "message": {
          "title": "Schedule your first prickle",
          "text": "You don't have a prickle on your calendar yet. Pick one for your first writing session and add it. If you miss it, pick another!",
          "url": "https://hub.quillandcup.com/my-prickles",
          "ref": "prickle",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      },
      {
        "id": "lapsed",
        "label": "Away for a while",
        "description": "For a member who has not been to a prickle in a while.",
        "message": {
          "title": "We miss you at prickles",
          "text": "We miss writing with you! Find your next prickle and put it on your calendar.",
          "url": "https://hub.quillandcup.com/my-prickles",
          "ref": "prickle",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      },
      {
        "id": "next",
        "label": "Next prickle",
        "description": "For a member who has been recently and has nothing coming up.",
        "message": {
          "title": "Find your next prickle",
          "text": "Ready for your next prickle? Find one that fits your week and add it to your calendar.",
          "url": "https://hub.quillandcup.com/my-prickles",
          "ref": "prickle",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "welcome",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "A new member's welcome",
        "description": "Once, when a member joins: how to sign in and a few things to try first.",
        "message": {
          "title": "Welcome to Hedgie Hub",
          "text": "Hedgie Hub is where the Quill & Cup writing community keeps your prickles (our group writing sessions), your projects and goals, and the other members. To sign in, enter your email address on the sign-in page, then use the code or the link we email you. Three good first things: put a prickle on your calendar, add a project and a goal under Writing, and look through Members to find fellow writers.",
          "url": "https://hub.quillandcup.com/login",
          "linkLabel": "Sign in",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "big_sister_match",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "new-member",
        "label": "To the new member",
        "description": "Who their big sister is.",
        "message": {
          "title": "Meet your new Big Sister in the Hedgie House!",
          "text": "Meet your Big Sister, Cleo! They'll show you around for your first month.",
          "url": "https://hub.quillandcup.com/big-sisters",
          "ref": "sample",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      },
      {
        "id": "big-sister",
        "label": "To the big sister",
        "description": "Who they are looking after.",
        "message": {
          "title": "You're a Big Sister, Cleo! You have a new member to welcome 💖",
          "text": "Ada just joined, and you're their Big Sister. Say hello and invite them to a prickle.",
          "url": "https://hub.quillandcup.com/big-sisters",
          "ref": "sample",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "changelog_digest",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "single",
        "label": "One thing new",
        "description": "A quiet week with one addition.",
        "message": {
          "title": "A calmer way to read your progress",
          "text": "Your goals page now shows a week at a glance, so you can see what you wrote without scrolling.",
          "url": "https://hub.quillandcup.com/changelog/sample-reading-view",
          "linkLabel": "Read more",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "*<https://hub.quillandcup.com/changelog/sample-reading-view|A calmer way to read your progress>*\nYour goals page now shows a week at a glance, so you can see what you wrote without scrolling."
              }
            },
            {
              "type": "context",
              "elements": [
                {
                  "type": "mrkdwn",
                  "text": "<https://hub.quillandcup.com/changelog/sample-reading-view|Read more>"
                }
              ]
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "penned_ready",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Ready to look through",
        "description": "Once a year, when the year in review is ready.",
        "message": {
          "title": "Your 2026 Penned is ready",
          "text": "Grab a coffee: your 2026 is ready to look through, at your own pace. The prickles you joined and whatever else your year holds. It is just for you, and you choose whether to share any of it.",
          "url": "https://hub.quillandcup.com/penned/2026",
          "linkLabel": "See your year",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "*Your 2026 Penned is ready*\nGrab a coffee: your 2026 is ready to look through, at your own pace. The prickles you joined and whatever else your year holds. It is just for you, and you choose whether to share any of it."
              }
            },
            {
              "type": "image",
              "image_url": "https://hub.quillandcup.com/penned/gift.gif",
              "alt_text": "A gift envelope opening, with the Quill & Cup hedgehog inside"
            },
            {
              "type": "actions",
              "elements": [
                {
                  "type": "button",
                  "text": {
                    "type": "plain_text",
                    "text": "Open your gift"
                  },
                  "url": "https://hub.quillandcup.com/penned/2026",
                  "style": "primary"
                }
              ]
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "marketing",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "A note from the team",
        "description": "A staff-written email to former members; the real ones have their own layout.",
        "message": {
          "text": "A note from the Quill & Cup team",
          "url": "https://hub.quillandcup.com",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "chat_dm",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "dm",
        "label": "A direct message",
        "description": "Someone wrote to the member and they have not read it.",
        "message": {
          "title": "New message from Cleo",
          "text": "Cleo sent you a direct message.",
          "url": "https://hub.quillandcup.com/chat",
          "linkLabel": "Open the conversation",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Cleo sent you a direct message.\n<https://hub.quillandcup.com/chat|Open the conversation>"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      },
      {
        "id": "group",
        "label": "A group conversation",
        "description": "A message in a conversation with several people.",
        "message": {
          "title": "New message from Cleo",
          "text": "Cleo sent a message in your group conversation.",
          "url": "https://hub.quillandcup.com/chat",
          "linkLabel": "Open the conversation",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Cleo sent a message in your group conversation.\n<https://hub.quillandcup.com/chat|Open the conversation>"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "chat_mention",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Mentioned in a channel",
        "description": "Someone mentioned the member in a channel.",
        "message": {
          "title": "Mentioned in #writing-sprints",
          "text": "Cleo mentioned you in #writing-sprints.",
          "url": "https://hub.quillandcup.com/chat",
          "linkLabel": "Open the conversation",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Cleo mentioned you in #writing-sprints.\n<https://hub.quillandcup.com/chat|Open the conversation>"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "chat_channel_message",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "A followed channel",
        "description": "A new message in a channel the member follows closely.",
        "message": {
          "title": "New message in #writing-sprints",
          "text": "New message from Cleo in #writing-sprints.",
          "url": "https://hub.quillandcup.com/chat",
          "linkLabel": "Open the channel",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "New message from Cleo in #writing-sprints.\n<https://hub.quillandcup.com/chat|Open the channel>"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "lesson_comment_reply",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "A reply to your comment",
        "description": "Someone replied under a lesson.",
        "message": {
          "title": "New reply to your comment",
          "text": "Cleo replied to your comment on “Writing your first scene”.",
          "url": "https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment",
          "linkLabel": "Read the reply",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Cleo replied to your comment on “Writing your first scene”.\n<https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|Read the reply>"
              }
            }
          ],
          "ref": "lesson-comments:sample-lesson",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "lesson_comment_instructor_reply",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "An instructor answered",
        "description": "An instructor replied to a question.",
        "message": {
          "title": "An instructor answered you",
          "text": "Linden, one of our instructors, replied to your comment on “Writing your first scene”.",
          "url": "https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment",
          "linkLabel": "Read the reply",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Linden, one of our instructors, replied to your comment on “Writing your first scene”.\n<https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|Read the reply>"
              }
            }
          ],
          "ref": "lesson-comments:sample-lesson",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      },
      {
        "id": "follower",
        "label": "A thread you follow",
        "description": "An instructor replied in a thread the member follows.",
        "message": {
          "title": "An instructor replied in a thread you follow",
          "text": "Linden, one of our instructors, replied in the comments on “Writing your first scene”, a lesson you follow.",
          "url": "https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment",
          "linkLabel": "Read the reply",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Linden, one of our instructors, replied in the comments on “Writing your first scene”, a lesson you follow.\n<https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|Read the reply>"
              }
            }
          ],
          "ref": "lesson-comments:sample-lesson",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "lesson_comment_mention",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Mentioned in a comment",
        "description": "Someone mentioned the member with @.",
        "message": {
          "title": "You were mentioned in a comment",
          "text": "Cleo mentioned you in a comment on “Writing your first scene”.",
          "url": "https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment",
          "linkLabel": "Read the comment",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "Cleo mentioned you in a comment on “Writing your first scene”.\n<https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|Read the comment>"
              }
            }
          ],
          "ref": "lesson-comments:sample-lesson",
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "lesson_comment_activity",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Once-a-day roundup",
        "description": "Lessons the member follows have new comments.",
        "message": {
          "title": "New comments on lessons you follow",
          "text": "4 new comments on 2 lessons you follow: 3 new comments on “Writing your first scene”; 1 new comment on “Revising with fresh eyes”.",
          "url": "https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment",
          "linkLabel": "Read the comments",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "New comments on lessons you follow:\n• <https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|“Writing your first scene”>: 3 new comments\n• <https://hub.quillandcup.com/courses/sample-course/lessons/sample-lesson?comment=sample-comment|“Revising with fresh eyes”>: 1 new comment"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  },
  {
    "kind": "lesson_comment_moderation",
    "sentAt": "2026-12-28T15:00:00.000Z",
    "variants": [
      {
        "id": "default",
        "label": "Comments waiting",
        "description": "For staff: reported or held comments.",
        "message": {
          "title": "Comments waiting for review",
          "text": "4 lesson comments are waiting for a look: 1 reported and 3 held for review, across 2 courses.",
          "url": "https://hub.quillandcup.com/admin/courses",
          "linkLabel": "Open the review queue",
          "slackBlocks": [
            {
              "type": "section",
              "text": {
                "type": "mrkdwn",
                "text": "4 lesson comments are waiting for a look: 1 reported and 3 held for review, across 2 courses.\n• Story Basics: 1 reported, 2 held\n• Revision Basics: 0 reported, 1 held\n<https://hub.quillandcup.com/admin/courses|Open the review queue>"
              }
            }
          ],
          "footerLinks": [
            {
              "label": "Notification settings",
              "url": "https://hub.quillandcup.com/settings/notifications"
            }
          ]
        }
      }
    ]
  }
] satisfies readonly NotificationFixture[];
