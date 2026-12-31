"""Practice cards and conversation starters."""
SCENARIOS = []


def card(category, title, ai, user, setting, opening, *goals):
    SCENARIOS.append(dict(category=category, title=title, ai=ai, user=user,
                          setting=setting, opening=opening, goals=goals))


card("Daily life", "Specialty coffee shop", "Barista", "Customer",
     "A busy café has a seasonal menu and very few dairy-free options.",
     "Morning! What kind of coffee are you in the mood for?",
     "Ask about the roast", "Request oat milk", "Confirm the takeaway price")
card("Travel", "Airport rebooking", "Gate agent", "Passenger",
     "A late flight means missing the last connection of the day.",
     "Your connection has already left. Where do you need to be by morning?",
     "Explain your deadline", "Compare two routes", "Request a hotel voucher")
card("Travel", "Hotel room issue", "Receptionist", "Guest",
     "A noisy air conditioner keeps waking you up on a fully booked night.",
     "Good evening, front desk. How can I help?",
     "Describe the noise", "Ask about another room", "Agree on a backup plan")
card("Daily life", "Clinic visit", "Receptionist", "Patient",
     "You need an appointment before an upcoming trip. Focus on scheduling only.",
     "Welcome! Would this be your first visit with us?",
     "Explain the visit", "Ask about availability", "Confirm what to bring")
card("Academic", "Conference Q&A", "Audience member", "Presenter",
     "You have presented a pilot study on remote collaboration to an international audience.",
     "Thanks for your talk. Why did you choose a small sample?",
     "Justify a choice", "Acknowledge a limitation", "Suggest further research")
card("Academic", "Visiting scholar discussion", "Lab lead", "Visiting researcher",
     "A six-week visit is starting and resources are shared by three teams.",
     "What would you most like to accomplish during your visit?",
     "Outline a project", "Negotiate lab time", "Agree on a deliverable")
card("Career", "Behavioral tech interview", "Hiring manager", "Candidate",
     "A product team is looking for someone who can handle shifting priorities.",
     "Tell me about a time your team disagreed about a deadline.",
     "Set the scene", "Explain your actions", "Quantify the result")
card("Career", "Team standup", "Team lead", "Team member",
     "A demo is due tomorrow and another team has not finished its part.",
     "Before we get into blockers, how did yesterday go?",
     "Share one win", "Flag a dependency", "Ask for specific help")
card("Daily life", "Apartment lease negotiation", "Landlord", "Tenant",
     "The rent is increasing and you want a shorter renewal.",
     "I hear you want to discuss the renewal. What did you have in mind?",
     "State your budget", "Offer a compromise", "Confirm terms in writing")
card("Daily life", "Dinner party small talk", "Fellow guest", "New neighbor",
     "It is your first neighborhood dinner and the host is busy cooking.",
     "I don't think we've met yet. How do you know the host?",
     "Introduce yourself", "Find common ground", "Suggest meeting again")

SPARKS = [
    ("What small habit has made your days better?", "stick with · little by little · payoff"),
    ("Where would you take a visitor for just one afternoon?", "hidden gem · stroll · worth a visit"),
    ("Which invention would you happily live without?", "trade-off · get by · unplug"),
    ("What makes someone easy to talk to?", "open up · put at ease · listen closely"),
    ("Which skill would you teach a friend?", "get the hang of · walk through · practice"),
    ("What would you change about the way cities work?", "commute · walkable · green space"),
    ("When did you last change your mind?", "see the point · reconsider · perspective"),
]
IELTS = [
    "Let's talk about home. What do you enjoy most about the area where you live?",
    "Describe a place you would like to visit again. Say where it is, when you went, what you did there and why you would return.",
    "How might tourism affect the character of a city over time?",
]
